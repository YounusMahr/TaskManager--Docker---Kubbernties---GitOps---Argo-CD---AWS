const express = require('express');
const cors = require('cors');
const amqp = require('amqplib');
const redis = require('redis');
const PDFDocument = require('pdfkit');

const app = express();
const PORT = process.env.PORT || 5003;
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://localhost:5672';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

app.use(cors());
app.use(express.json());

// Clients
let redisClient = null;
let rabbitChannel = null;

// Initialize Redis
async function connectRedis() {
  try {
    redisClient = redis.createClient({ url: REDIS_URL });
    redisClient.on('error', (err) => console.error('Redis Client Error', err));
    await redisClient.connect();
    console.log('Connected to Redis successfully');
  } catch (err) {
    console.error('Failed to connect to Redis:', err.message);
  }
}

// Initialize RabbitMQ Consumer
async function connectRabbitMQ(retries = 5, delay = 5000) {
  for (let i = 0; i < retries; i++) {
    try {
      console.log(`Report Worker connecting to RabbitMQ at ${RABBITMQ_URL} (Attempt ${i + 1}/${retries})...`);
      const connection = await amqp.connect(RABBITMQ_URL);
      rabbitChannel = await connection.createChannel();
      await rabbitChannel.assertQueue('task-events', { durable: true });
      
      console.log('Report Worker connected to RabbitMQ. Subscribing to "task-events"...');
      
      rabbitChannel.consume('task-events', async (msg) => {
        if (msg !== null) {
          try {
            const event = JSON.parse(msg.content.toString());
            console.log('Received event:', event.eventType, 'for task:', event.data.taskId);
            
            if (event.eventType === 'TASK_COMPLETED') {
              await processTaskCompleted(event.data);
            }
            rabbitChannel.ack(msg);
          } catch (err) {
            console.error('Error processing message:', err);
            // Re-queue or reject? We reject and requeue = false for demo stability
            rabbitChannel.nack(msg, false, false);
          }
        }
      });
      return;
    } catch (err) {
      console.error(`RabbitMQ connection failed in Report Worker: ${err.message}`);
      if (i < retries - 1) {
        console.log(`Waiting ${delay / 1000}s before next retry...`);
        await new Promise(res => setTimeout(res, delay));
      }
    }
  }
}

// Event processing logic
async function processTaskCompleted(data) {
  if (!redisClient) {
    console.warn('Redis client not available. Event stats skipped.');
    return;
  }
  
  const { title, username, createdAt, timestamp } = data;
  
  // Calculate Cycle Time in minutes
  const createdDate = new Date(createdAt);
  const completedDate = new Date(timestamp);
  const cycleTimeMinutes = Math.max(0, Math.round((completedDate - createdDate) / 60000));
  
  try {
    // 1. Increment total completed count
    await redisClient.incr('scaleflow:total_completed');
    
    // 2. Increment total cycle time
    await redisClient.incrBy('scaleflow:total_cycle_time_min', cycleTimeMinutes);
    
    // 3. Increment per-user completed count
    await redisClient.hIncrBy('scaleflow:user_completed', username, 1);
    
    // 4. Push recent completion to a list (keep last 10)
    const completionRecord = JSON.stringify({
      title,
      username,
      completedAt: completedDate.toISOString(),
      cycleTimeMinutes
    });
    await redisClient.lPush('scaleflow:recent_completions', completionRecord);
    await redisClient.lTrim('scaleflow:recent_completions', 0, 9);
    
    console.log(`Stats updated in Redis for task completed by "${username}" in ${cycleTimeMinutes} mins.`);
  } catch (err) {
    console.error('Failed to update stats in Redis:', err);
  }
}

// Health Check
app.get('/health', (req, res) => {
  res.json({
    status: 'UP',
    service: 'report-worker',
    redis: redisClient && redisClient.isOpen ? 'CONNECTED' : 'DISCONNECTED',
    rabbitmq: rabbitChannel ? 'CONNECTED' : 'DISCONNECTED'
  });
});

// GET stats endpoint
app.get('/api/reports/stats', async (req, res) => {
  try {
    if (!redisClient || !redisClient.isOpen) {
      return res.status(503).json({ error: 'Stats database currently unavailable' });
    }
    
    const totalCompleted = parseInt(await redisClient.get('scaleflow:total_completed') || '0', 10);
    const totalCycleTime = parseInt(await redisClient.get('scaleflow:total_cycle_time_min') || '0', 10);
    const userCompleted = await redisClient.hGetAll('scaleflow:user_completed') || {};
    
    const recentList = await redisClient.lRange('scaleflow:recent_completions', 0, -1) || [];
    const recentCompletions = recentList.map(record => JSON.parse(record));
    
    const averageCycleTimeMin = totalCompleted > 0 ? Math.round(totalCycleTime / totalCompleted) : 0;
    
    res.json({
      totalCompleted,
      averageCycleTimeMin,
      userCompleted,
      recentCompletions
    });
  } catch (err) {
    console.error('Failed to fetch stats:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET download pdf report endpoint
app.get('/api/reports/download', async (req, res) => {
  try {
    if (!redisClient || !redisClient.isOpen) {
      return res.status(503).send('Stats database currently unavailable');
    }

    const totalCompleted = await redisClient.get('scaleflow:total_completed') || '0';
    const totalCycleTime = parseInt(await redisClient.get('scaleflow:total_cycle_time_min') || '0', 10);
    const userCompleted = await redisClient.hGetAll('scaleflow:user_completed') || {};
    const recentList = await redisClient.lRange('scaleflow:recent_completions', 0, -1) || [];
    const recentCompletions = recentList.map(record => JSON.parse(record));
    
    const averageCycleTimeMin = parseInt(totalCompleted, 10) > 0 ? Math.round(totalCycleTime / parseInt(totalCompleted, 10)) : 0;

    // Create a PDF document
    const doc = new PDFDocument({ margin: 50 });
    
    // Set headers
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename=scaleflow-productivity-report.pdf');
    
    // Pipe the PDF directly to Express response
    doc.pipe(res);
    
    // --- PDF Styling & Content ---
    // Title Banner
    doc.fillColor('#1e293b')
       .fontSize(24)
       .text('ScaleFlow Productivity Report', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(10)
       .fillColor('#64748b')
       .text(`Generated on: ${new Date().toLocaleString()}`, { align: 'center' });
    
    doc.moveDown(1.5);
    
    // Draw a horizontal line separator
    doc.moveTo(50, doc.y)
       .lineTo(550, doc.y)
       .strokeColor('#cbd5e1')
       .stroke();
    
    doc.moveDown(1.5);
    
    // Key Performance Indicators (KPIs) Box
    doc.fillColor('#0f172a')
       .fontSize(16)
       .text('Key Metrics');
    doc.moveDown(0.5);
    
    const kpiY = doc.y;
    // KPI 1: Completed Tasks Box
    doc.rect(50, kpiY, 230, 70)
       .fillColor('#f8fafc')
       .fillAndStroke('#cbd5e1');
    doc.fillColor('#475569').fontSize(10).text('TOTAL TASKS COMPLETED', 65, kpiY + 15);
    doc.fillColor('#0284c7').fontSize(22).text(totalCompleted, 65, kpiY + 30);
    
    // KPI 2: Avg Cycle Time Box
    doc.rect(300, kpiY, 250, 70)
       .fillColor('#f8fafc')
       .fillAndStroke('#cbd5e1');
    doc.fillColor('#475569').fontSize(10).text('AVERAGE CYCLE TIME', 315, kpiY + 15);
    doc.fillColor('#16a34a').fontSize(20).text(`${averageCycleTimeMin} minutes`, 315, kpiY + 32);
    
    doc.moveDown(5);
    
    // Productivity by Developer
    doc.fillColor('#0f172a')
       .fontSize(16)
       .text('Developer Contributions');
    doc.moveDown(0.5);
    
    const users = Object.keys(userCompleted);
    if (users.length === 0) {
      doc.fontSize(11).fillColor('#64748b').text('No task contributions recorded yet.');
      doc.moveDown(1.5);
    } else {
      users.forEach(user => {
        doc.fontSize(11)
           .fillColor('#1e293b')
           .text(`•  ${user}: `, { continued: true })
           .fillColor('#0284c7')
           .text(`${userCompleted[user]} tasks completed`);
      });
      doc.moveDown(1.5);
    }
    
    // Recent Task Completions Table
    doc.fillColor('#0f172a')
       .fontSize(16)
       .text('Recent Task Completions');
    doc.moveDown(0.5);
    
    if (recentCompletions.length === 0) {
      doc.fontSize(11).fillColor('#64748b').text('No completed tasks recorded in recent history.');
    } else {
      // Table Header
      const tableTop = doc.y;
      doc.fontSize(10).fillColor('#475569');
      doc.text('Task Title', 50, tableTop);
      doc.text('Developer', 250, tableTop);
      doc.text('Cycle Time', 400, tableTop);
      doc.text('Completed At', 480, tableTop);
      
      doc.moveTo(50, tableTop + 15)
         .lineTo(550, tableTop + 15)
         .strokeColor('#e2e8f0')
         .stroke();
         
      let currentY = tableTop + 20;
      doc.fillColor('#334155');
      
      recentCompletions.forEach((task) => {
        // Truncate title if too long
        const shortTitle = task.title.length > 30 ? task.title.substring(0, 28) + '...' : task.title;
        doc.text(shortTitle, 50, currentY);
        doc.text(task.username, 250, currentY);
        doc.text(`${task.cycleTimeMinutes} mins`, 400, currentY);
        doc.text(new Date(task.completedAt).toLocaleDateString(), 480, currentY);
        currentY += 18;
      });
    }
    
    // Footer note
    doc.fontSize(8)
       .fillColor('#94a3b8')
       .text('ScaleFlow DevOps & Kubernetes Demo Application - Generated Dynamically from Redis Storage.', 50, 720, { align: 'center' });

    // End document
    doc.end();
  } catch (err) {
    console.error('Failed to generate report:', err);
    res.status(500).send('Error generating report document');
  }
});

// Boot connections and HTTP listener
async function boot() {
  await connectRedis();
  await connectRabbitMQ();
  
  app.listen(PORT, () => {
    console.log(`Report Service & Worker running on port ${PORT}`);
  });
}

boot();

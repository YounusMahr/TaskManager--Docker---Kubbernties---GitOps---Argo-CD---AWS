const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const amqp = require('amqplib');
const Task = require('./models/Task');

const app = express();
const PORT = process.env.PORT || 5002;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/scaleflow_tasks';
const JWT_SECRET = process.env.JWT_SECRET || 'scaleflow_super_secret_key';
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://localhost:5672';

app.use(cors());
app.use(express.json());

// State variables for RabbitMQ channel
let rabbitChannel = null;

// Connect to MongoDB
mongoose.connect(MONGO_URI)
  .then(() => console.log('Connected to MongoDB (Task DB)'))
  .catch(err => {
    console.error('Failed to connect to MongoDB', err);
    process.exit(1);
  });

// Connect to RabbitMQ with automatic retries
async function connectRabbitMQ(retries = 5, delay = 5000) {
  for (let i = 0; i < retries; i++) {
    try {
      console.log(`Connecting to RabbitMQ at ${RABBITMQ_URL} (Attempt ${i + 1}/${retries})...`);
      const connection = await amqp.connect(RABBITMQ_URL);
      rabbitChannel = await connection.createChannel();
      await rabbitChannel.assertQueue('task-events', { durable: true });
      console.log('Connected to RabbitMQ successfully. Queue "task-events" asserted.');
      return;
    } catch (err) {
      console.error(`RabbitMQ connection failed: ${err.message}`);
      if (i < retries - 1) {
        console.log(`Waiting ${delay / 1000}s before next retry...`);
        await new Promise(res => setTimeout(res, delay));
      }
    }
  }
  console.warn('Could not establish RabbitMQ connection. Event publishing will be skipped.');
}

connectRabbitMQ();

// Auth Middleware
const authMiddleware = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Access denied. No token provided.' });
  }

  const token = authHeader.split(' ')[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // { userId, username }
    next();
  } catch (err) {
    res.status(400).json({ error: 'Invalid token.' });
  }
};

// Health Check
app.get('/health', (req, res) => {
  res.json({
    status: 'UP',
    service: 'task-service',
    rabbitmq: rabbitChannel ? 'CONNECTED' : 'DISCONNECTED'
  });
});

// GET all tasks for current user
app.get('/api/tasks', authMiddleware, async (req, res) => {
  try {
    const tasks = await Task.find({ userId: req.user.userId }).sort({ createdAt: -1 });
    res.json(tasks);
  } catch (err) {
    console.error('Fetch tasks error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST create task
app.post('/api/tasks', authMiddleware, async (req, res) => {
  try {
    const { title, description } = req.body;
    if (!title) {
      return res.status(400).json({ error: 'Title is required' });
    }

    const task = new Task({
      title,
      description,
      userId: req.user.userId,
      username: req.user.username
    });

    await task.save();
    res.status(201).json(task);
  } catch (err) {
    console.error('Create task error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// PUT update task (includes drag and drop transitions)
app.put('/api/tasks/:id', authMiddleware, async (req, res) => {
  try {
    const { title, description, status } = req.body;
    const task = await Task.findOne({ _id: req.params.id, userId: req.user.userId });

    if (!task) {
      return res.status(404).json({ error: 'Task not found or unauthorized' });
    }

    const oldStatus = task.status;

    if (title !== undefined) task.title = title;
    if (description !== undefined) task.description = description;
    
    if (status !== undefined && ['Todo', 'In Progress', 'Done'].includes(status)) {
      task.status = status;
      if (status === 'Done' && oldStatus !== 'Done') {
        task.completedAt = new Date();
      } else if (status !== 'Done') {
        task.completedAt = undefined;
      }
    }

    await task.save();

    // If task transitioned to "Done", publish an event to RabbitMQ
    if (status === 'Done' && oldStatus !== 'Done' && rabbitChannel) {
      const eventPayload = {
        eventId: new mongoose.Types.ObjectId().toString(),
        eventType: 'TASK_COMPLETED',
        timestamp: task.completedAt,
        data: {
          taskId: task._id.toString(),
          title: task.title,
          userId: task.userId,
          username: task.username,
          createdAt: task.createdAt
        }
      };

      try {
        const published = rabbitChannel.sendToQueue(
          'task-events',
          Buffer.from(JSON.stringify(eventPayload)),
          { persistent: true }
        );
        if (published) {
          console.log(`Published TASK_COMPLETED event for task: ${task._id}`);
        }
      } catch (err) {
        console.error('Failed to publish RabbitMQ event:', err);
      }
    }

    res.json(task);
  } catch (err) {
    console.error('Update task error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// DELETE task
app.delete('/api/tasks/:id', authMiddleware, async (req, res) => {
  try {
    const task = await Task.findOneAndDelete({ _id: req.params.id, userId: req.user.userId });
    if (!task) {
      return res.status(404).json({ error: 'Task not found or unauthorized' });
    }
    res.json({ message: 'Task deleted successfully', taskId: req.params.id });
  } catch (err) {
    console.error('Delete task error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.listen(PORT, () => {
  console.log(`Task Service running on port ${PORT}`);
});

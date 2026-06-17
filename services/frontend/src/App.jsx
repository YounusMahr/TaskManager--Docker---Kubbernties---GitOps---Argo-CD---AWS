import React, { useState, useEffect } from 'react';
import { 
  Activity, 
  CheckCircle2, 
  Clock, 
  Plus, 
  Trash2, 
  Download, 
  LogOut, 
  User, 
  ArrowRight, 
  ArrowLeft,
  AlertCircle
} from 'lucide-react';

// API Environment Handler for Dev vs Prod Ingress
const getApiUrls = () => {
  const isLocalDev = window.location.hostname === 'localhost' && window.location.port === '3000';
  return {
    auth: isLocalDev ? 'http://localhost:5001/api/auth' : '/api/auth',
    tasks: isLocalDev ? 'http://localhost:5002/api/tasks' : '/api/tasks',
    reports: isLocalDev ? 'http://localhost:5003/api/reports' : '/api/reports'
  };
};

const API = getApiUrls();

function App() {
  // Auth state
  const [token, setToken] = useState(localStorage.getItem('token') || '');
  const [user, setUser] = useState(null);
  const [isRegister, setIsRegister] = useState(false);
  const [authForm, setAuthForm] = useState({ username: '', email: '', password: '' });
  
  // Dashboard & Task state
  const [tasks, setTasks] = useState([]);
  const [stats, setStats] = useState({ totalCompleted: 0, averageCycleTimeMin: 0, userCompleted: {} });
  const [error, setError] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newTask, setNewTask] = useState({ title: '', description: '' });

  // Fetch user profile on load or token change
  useEffect(() => {
    if (token) {
      localStorage.setItem('token', token);
      fetchUserProfile();
    } else {
      localStorage.removeItem('token');
      setUser(null);
    }
  }, [token]);

  // Fetch tasks and statistics if logged in
  useEffect(() => {
    if (user) {
      fetchTasks();
      fetchStats();
      // Poll stats every 10 seconds for real-time dashboard updates
      const interval = setInterval(fetchStats, 10000);
      return () => clearInterval(interval);
    }
  }, [user]);

  const fetchUserProfile = async () => {
    try {
      const res = await fetch(`${API.auth}/me`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setUser(data);
      } else {
        setToken('');
      }
    } catch (err) {
      console.error('Auth check failed:', err);
      setToken('');
    }
  };

  const fetchTasks = async () => {
    try {
      const res = await fetch(API.tasks, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setTasks(data);
      } else {
        setError('Failed to fetch tasks.');
      }
    } catch (err) {
      setError('Task Service is unreachable.');
    }
  };

  const fetchStats = async () => {
    try {
      const res = await fetch(`${API.reports}/stats`);
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch (err) {
      console.warn('Report service is currently offline or unreachable.');
    }
  };

  // Auth Operations
  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const url = isRegister ? `${API.auth}/register` : `${API.auth}/login`;
    const payload = isRegister 
      ? authForm 
      : { email: authForm.email, password: authForm.password };

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (res.ok) {
        setToken(data.token);
        setAuthForm({ username: '', email: '', password: '' });
      } else {
        setError(data.error || 'Authentication failed');
      }
    } catch (err) {
      setError('Auth service connection refused.');
    }
  };

  // Task Operations
  const handleAddTask = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await fetch(API.tasks, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(newTask)
      });
      if (res.ok) {
        const created = await res.json();
        setTasks([created, ...tasks]);
        setNewTask({ title: '', description: '' });
        setIsModalOpen(false);
      } else {
        const errData = await res.json();
        setError(errData.error || 'Failed to create task');
      }
    } catch (err) {
      setError('Failed to contact Task Service.');
    }
  };

  const handleUpdateTaskStatus = async (taskId, newStatus) => {
    setError('');
    try {
      const res = await fetch(`${API.tasks}/${taskId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        const updated = await res.json();
        setTasks(tasks.map(t => t._id === taskId ? updated : t));
        // Trigger quick stats fetch if completing a task
        if (newStatus === 'Done') {
          setTimeout(fetchStats, 1000);
        }
      } else {
        setError('Failed to update task.');
      }
    } catch (err) {
      setError('Connection error updating task.');
    }
  };

  const handleDeleteTask = async (taskId) => {
    setError('');
    try {
      const res = await fetch(`${API.tasks}/${taskId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setTasks(tasks.filter(t => t._id !== taskId));
      } else {
        setError('Failed to delete task.');
      }
    } catch (err) {
      setError('Connection error deleting task.');
    }
  };

  const handleDownloadReport = () => {
    // Open in new tab or trigger browser download directly
    window.open(`${API.reports}/download`, '_blank');
  };

  const handleSignOut = () => {
    setToken('');
    setUser(null);
  };

  // Render Login Panel
  if (!user) {
    return (
      <div className="app-container auth-wrapper">
        <div className="glass-panel auth-card">
          <div className="auth-header">
            <h1 className="brand brand-icon" style={{ justifyContent: 'center', marginBottom: '1rem' }}>
              ⚡ ScaleFlow
            </h1>
            <h2 className="auth-title">{isRegister ? 'Create Account' : 'Welcome Back'}</h2>
            <p className="auth-subtitle">
              {isRegister ? 'Sign up to manage your team task flows' : 'Sign in to access your Kanban boards'}
            </p>
          </div>

          {error && (
            <div className="error-banner">
              <AlertCircle size={16} style={{ marginRight: '0.5rem', verticalAlign: 'middle' }} />
              {error}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {isRegister && (
              <div className="form-group">
                <label className="form-label">Username</label>
                <input 
                  type="text" 
                  className="form-input" 
                  placeholder="john_doe"
                  value={authForm.username}
                  onChange={(e) => setAuthForm({ ...authForm, username: e.target.value })}
                  required
                />
              </div>
            )}
            <div className="form-group">
              <label className="form-label">Email Address</label>
              <input 
                type="email" 
                className="form-input" 
                placeholder="you@example.com"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label className="form-label">Password</label>
              <input 
                type="password" 
                className="form-input" 
                placeholder="••••••••"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" style={{ marginTop: '0.5rem' }}>
              {isRegister ? 'Register' : 'Sign In'}
            </button>
          </form>

          <p className="auth-footer">
            {isRegister ? 'Already have an account?' : "Don't have an account?"}
            <button 
              className="auth-toggle-btn"
              onClick={() => {
                setIsRegister(!isRegister);
                setError('');
              }}
            >
              {isRegister ? 'Sign In' : 'Register'}
            </button>
          </p>
        </div>
      </div>
    );
  }

  // Group tasks by status
  const todoTasks = tasks.filter(t => t.status === 'Todo');
  const progressTasks = tasks.filter(t => t.status === 'In Progress');
  const doneTasks = tasks.filter(t => t.status === 'Done');

  return (
    <div className="app-container">
      {/* Header bar */}
      <header className="navbar">
        <div className="brand">
          <span className="brand-icon">⚡</span> ScaleFlow
        </div>
        <div className="nav-actions">
          <button className="btn btn-secondary btn-sm" onClick={handleDownloadReport}>
            <Download size={15} /> Download PDF Report
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--color-text-secondary)' }}>
            <User size={16} />
            <span style={{ fontWeight: 500, color: 'var(--color-text-primary)' }}>{user.username}</span>
          </div>
          <button className="btn btn-danger btn-sm" onClick={handleSignOut}>
            <LogOut size={14} />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="dashboard-main">
        {error && (
          <div className="error-banner" style={{ margin: 0 }}>
            <AlertCircle size={16} style={{ marginRight: '0.5rem', verticalAlign: 'middle' }} />
            {error}
          </div>
        )}

        {/* Real-time KPI Stats Banner */}
        <section className="stats-banner">
          <div className="glass-panel stat-item">
            <div className="stat-icon-container completed">
              <CheckCircle2 size={24} />
            </div>
            <div className="stat-details">
              <span className="stat-value">{stats.totalCompleted || 0}</span>
              <span className="stat-label">Total Completed</span>
            </div>
          </div>

          <div className="glass-panel stat-item">
            <div className="stat-icon-container time">
              <Clock size={24} />
            </div>
            <div className="stat-details">
              <span className="stat-value">{stats.averageCycleTimeMin || 0}m</span>
              <span className="stat-label">Avg Lead Time</span>
            </div>
          </div>

          <div className="glass-panel stat-item">
            <div className="stat-icon-container user">
              <Activity size={24} />
            </div>
            <div className="stat-details">
              <span className="stat-value">{stats.userCompleted[user.username] || 0}</span>
              <span className="stat-label">Your Contributions</span>
            </div>
          </div>
        </section>

        {/* Board Section */}
        <section className="board-section">
          <div className="board-header-row">
            <h2 className="board-title">Sprint Board</h2>
            <button className="btn btn-primary" onClick={() => setIsModalOpen(true)}>
              <Plus size={16} /> Add Card
            </button>
          </div>

          <div className="kanban-grid">
            {/* Column 1: Todo */}
            <div className="kanban-column">
              <div className="column-header">
                <div className="column-title-container">
                  <span className="column-indicator todo"></span>
                  <h3 className="column-title">To Do</h3>
                </div>
                <span className="column-count">{todoTasks.length}</span>
              </div>
              <div className="cards-container">
                {todoTasks.map(task => (
                  <div key={task._id} className="glass-panel task-card">
                    <div className="task-card-glow todo"></div>
                    <h4 className="task-card-title">{task.title}</h4>
                    {task.description && <p className="task-card-desc">{task.description}</p>}
                    <div className="task-card-meta">
                      <span>By {task.username}</span>
                      <div className="task-card-actions">
                        <button 
                          className="btn btn-text btn-sm" 
                          title="Start Progress"
                          onClick={() => handleUpdateTaskStatus(task._id, 'In Progress')}
                        >
                          <ArrowRight size={14} />
                        </button>
                        <button 
                          className="btn btn-text btn-sm text-danger" 
                          title="Delete Card"
                          onClick={() => handleDeleteTask(task._id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Column 2: In Progress */}
            <div className="kanban-column">
              <div className="column-header">
                <div className="column-title-container">
                  <span className="column-indicator progress"></span>
                  <h3 className="column-title">In Progress</h3>
                </div>
                <span className="column-count">{progressTasks.length}</span>
              </div>
              <div className="cards-container">
                {progressTasks.map(task => (
                  <div key={task._id} className="glass-panel task-card">
                    <div className="task-card-glow progress"></div>
                    <h4 className="task-card-title">{task.title}</h4>
                    {task.description && <p className="task-card-desc">{task.description}</p>}
                    <div className="task-card-meta">
                      <span>By {task.username}</span>
                      <div className="task-card-actions">
                        <button 
                          className="btn btn-text btn-sm" 
                          title="Move back to Todo"
                          onClick={() => handleUpdateTaskStatus(task._id, 'Todo')}
                        >
                          <ArrowLeft size={14} />
                        </button>
                        <button 
                          className="btn btn-text btn-sm" 
                          title="Complete Task"
                          onClick={() => handleUpdateTaskStatus(task._id, 'Done')}
                        >
                          <ArrowRight size={14} />
                        </button>
                        <button 
                          className="btn btn-text btn-sm" 
                          title="Delete Card"
                          onClick={() => handleDeleteTask(task._id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Column 3: Done */}
            <div className="kanban-column">
              <div className="column-header">
                <div className="column-title-container">
                  <span className="column-indicator done"></span>
                  <h3 className="column-title">Completed</h3>
                </div>
                <span className="column-count">{doneTasks.length}</span>
              </div>
              <div className="cards-container">
                {doneTasks.map(task => (
                  <div key={task._id} className="glass-panel task-card">
                    <div className="task-card-glow done"></div>
                    <h4 className="task-card-title" style={{ textDecoration: 'line-through', opacity: 0.7 }}>
                      {task.title}
                    </h4>
                    {task.description && <p className="task-card-desc" style={{ opacity: 0.6 }}>{task.description}</p>}
                    <div className="task-card-meta">
                      <span>By {task.username}</span>
                      <div className="task-card-actions">
                        <button 
                          className="btn btn-text btn-sm" 
                          title="Reopen Task"
                          onClick={() => handleUpdateTaskStatus(task._id, 'In Progress')}
                        >
                          <ArrowLeft size={14} />
                        </button>
                        <button 
                          className="btn btn-text btn-sm" 
                          title="Delete Card"
                          onClick={() => handleDeleteTask(task._id)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Add Task Modal Dialog */}
      {isModalOpen && (
        <div className="modal-overlay">
          <div className="glass-panel modal-content">
            <div className="modal-header">
              <h3 className="modal-title">Create Task Card</h3>
            </div>
            <form onSubmit={handleAddTask} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
              <div className="form-group">
                <label className="form-label">Task Title</label>
                <input 
                  type="text" 
                  className="form-input"
                  placeholder="e.g. Write Dockerfile templates"
                  value={newTask.title}
                  onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Description (Optional)</label>
                <textarea 
                  className="form-input" 
                  rows="3"
                  placeholder="Provide context or details about the task..."
                  value={newTask.description}
                  onChange={(e) => setNewTask({ ...newTask, description: e.target.value })}
                  style={{ resize: 'vertical' }}
                />
              </div>

              <div className="modal-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setIsModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Create Card
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;

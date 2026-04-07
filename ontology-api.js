#!/usr/bin/env node
/**
 * Simple Express API for Kanban board ↔ Ontology sync
 * 
 * Serves as bridge between Lovable frontend and ontology backend
 * Allows reading/writing tasks to ontology graph
 * 
 * Usage: node ontology-api.js
 * Then configure Lovable to POST/GET to http://localhost:3001/api/...
 */

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');

const app = express();
const PORT = process.env.PORT || 3001;

// Paths
const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const GRAPH_PATH = path.join(WORKSPACE_ROOT, 'memory', 'ontology', 'graph.jsonl');
const ONTOLOGY_SCRIPT = path.join(WORKSPACE_ROOT, 'skills', 'ontology', 'ontology.py');

// Middleware
app.use(cors({
  origin: '*',
  credentials: false,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());

// Ensure ontology dir exists
function ensureOntologyDir() {
  const ontologyDir = path.join(WORKSPACE_ROOT, 'memory', 'ontology');
  if (!fs.existsSync(ontologyDir)) {
    fs.mkdirSync(ontologyDir, { recursive: true });
    fs.writeFileSync(path.join(ontologyDir, 'graph.jsonl'), '');
  }
}

// Utility: Run ontology script with file-based JSON to avoid escaping issues
function runOntologyCreate(props) {
  try {
    ensureOntologyDir();
    // Write props to temp file
    const tmpFile = `/tmp/ontology_create_${Date.now()}_${Math.random().toString(36).slice(2)}.json`;
    fs.writeFileSync(tmpFile, JSON.stringify(props));
    
    // Run python script with file path
    const cmd = `cd ${WORKSPACE_ROOT} && python3 -c "
import json
import sys
sys.path.insert(0, 'skills/ontology')
from ontology import create_entity

props = json.load(open('${tmpFile}'))
entity = create_entity('Task', props, '${GRAPH_PATH}')
print(json.dumps(entity))
"`;
    const result = execSync(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    fs.unlinkSync(tmpFile);
    return JSON.parse(result);
  } catch (err) {
    console.error('Create task error:', err.message);
    throw err;
  }
}

function runOntologyGet(entityId) {
  try {
    ensureOntologyDir();
    const cmd = `cd ${WORKSPACE_ROOT} && python3 -c "
import json
import sys
sys.path.insert(0, 'skills/ontology')
from ontology import get_entity

entity = get_entity('${entityId}', '${GRAPH_PATH}')
if entity:
    print(json.dumps(entity))
else:
    print(json.dumps(None))
"`;
    const result = execSync(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    return JSON.parse(result);
  } catch (err) {
    console.error('Get entity error:', err.message);
    throw err;
  }
}

function runOntologyList() {
  try {
    ensureOntologyDir();
    const cmd = `cd ${WORKSPACE_ROOT} && python3 -c "
import json
import sys
sys.path.insert(0, 'skills/ontology')
from ontology import list_entities

entities = list_entities('Task', '${GRAPH_PATH}')
print(json.dumps(entities))
"`;
    const result = execSync(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    return JSON.parse(result);
  } catch (err) {
    console.error('List entities error:', err.message);
    throw err;
  }
}

function runOntologyUpdate(entityId, properties) {
  try {
    ensureOntologyDir();
    const tmpFile = `/tmp/ontology_update_${Date.now()}_${Math.random().toString(36).slice(2)}.json`;
    fs.writeFileSync(tmpFile, JSON.stringify(properties));
    
    const cmd = `cd ${WORKSPACE_ROOT} && python3 -c "
import json
import sys
sys.path.insert(0, 'skills/ontology')
from ontology import update_entity

props = json.load(open('${tmpFile}'))
entity = update_entity('${entityId}', props, '${GRAPH_PATH}')
if entity:
    print(json.dumps(entity))
else:
    print(json.dumps(None))
"`;
    const result = execSync(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    fs.unlinkSync(tmpFile);
    return JSON.parse(result);
  } catch (err) {
    console.error('Update entity error:', err.message);
    throw err;
  }
}

function runOntologyDelete(entityId) {
  try {
    ensureOntologyDir();
    const cmd = `cd ${WORKSPACE_ROOT} && python3 -c "
import json
import sys
sys.path.insert(0, 'skills/ontology')
from ontology import delete_entity

result = delete_entity('${entityId}', '${GRAPH_PATH}')
print(json.dumps(result))
"`;
    execSync(cmd, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    return true;
  } catch (err) {
    console.error('Delete entity error:', err.message);
    throw err;
  }
}

// GET /api/tasks — Get all tasks
app.get('/api/tasks', (req, res) => {
  try {
    const tasks = runOntologyList();
    res.json(tasks || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/tasks/:id — Get single task
app.get('/api/tasks/:id', (req, res) => {
  try {
    const task = runOntologyGet(req.params.id);
    if (task) {
      res.json(task);
    } else {
      res.status(404).json({ error: 'Task not found' });
    }
  } catch (err) {
    res.status(404).json({ error: 'Task not found' });
  }
});

// POST /api/tasks — Create new task
app.post('/api/tasks', (req, res) => {
  try {
    const { title, description, priority, project, dueDate } = req.body;
    
    const props = {
      title,
      description: description || '',
      status: 'open',
      priority: priority || 'Medium',
      project: project || 'General',
      dueDate: dueDate || null,
      createdAt: new Date().toISOString()
    };
    
    const task = runOntologyCreate(props);
    res.status(201).json(task);
  } catch (err) {
    console.error('POST /api/tasks error:', err.message);
    res.status(400).json({ error: err.message });
  }
});

// PUT /api/tasks/:id — Update task
app.put('/api/tasks/:id', (req, res) => {
  try {
    const { status, priority, description, dueDate } = req.body;
    
    const updates = {};
    if (status) updates.status = status;
    if (priority) updates.priority = priority;
    if (description !== undefined) updates.description = description;
    if (dueDate !== undefined) updates.dueDate = dueDate;
    updates.updatedAt = new Date().toISOString();
    
    const task = runOntologyUpdate(req.params.id, updates);
    res.json(task);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /api/tasks/:id — Delete task
app.delete('/api/tasks/:id', (req, res) => {
  try {
    runOntologyDelete(req.params.id);
    res.json({ deleted: req.params.id });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/projects — Get list of unique projects
app.get('/api/projects', (req, res) => {
  try {
    const tasks = runOntologyList();
    const projects = [...new Set(tasks.map(t => t.properties.project))];
    res.json(projects);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Config endpoint (for Lovable to know the API URL at runtime)
app.get('/api/config', (req, res) => {
  res.json({ 
    apiUrl: process.env.API_URL || 'http://localhost:3001',
    timestamp: new Date().toISOString()
  });
});

// Start server - bind to all interfaces so it's accessible from network
app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Ontology API running on http://0.0.0.0:${PORT} (accessible as http://192.168.0.90:${PORT})`);
  console.log(`\nEndpoints:`);
  console.log(`  GET  /api/tasks                    - List all tasks`);
  console.log(`  GET  /api/tasks/:id                - Get single task`);
  console.log(`  POST /api/tasks                    - Create task`);
  console.log(`  PUT  /api/tasks/:id                - Update task`);
  console.log(`  DELETE /api/tasks/:id              - Delete task`);
  console.log(`  GET  /api/projects                 - List all projects`);
  console.log(`  GET  /api/health                   - Health check`);
  console.log(`\nWorking directory: ${WORKSPACE_ROOT}`);
  console.log(`Graph file: ${GRAPH_PATH}`);
});

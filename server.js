require('dotenv').config();
const express = require('express');
const cors = require('cors');
const db = require('./db');

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// ==========================================================================
// REST API ENDPOINTS
// ==========================================================================

// 1. GET ALL INCIDENTS (Fetch list with Upvote count)
app.get('/api/incidents', async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT i.*, COUNT(u.upvote_id) AS upvotes_count 
            FROM incidents i 
            LEFT JOIN upvotes u ON i.incident_id = u.incident_id 
            GROUP BY i.incident_id 
            ORDER BY i.created_at DESC
        `);
        res.json(rows);
    } catch (err) {
        console.error('Error fetching incidents:', err);
        res.status(500).json({ error: 'Failed to fetch incidents' });
    }
});

// 2. GET USER DETAILS (Fetch Trust Score)
app.get('/api/users/:id', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT user_id, name, trust_score, role FROM users WHERE user_id = ?', [req.params.id]);
        if (rows.length === 0) {
            return res.status(404).json({ error: 'User not found' });
        }
        res.json(rows[0]);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch user' });
    }
});

// 3. POST NEW INCIDENT (Save report to DB)
app.post('/api/incidents', async (req, res) => {
    const { user_id, type, latitude, longitude, description } = req.body;

    if (!type || !latitude || !longitude) {
        return res.status(400).json({ error: 'Missing required fields' });
    }

    try {
        const defaultUserId = user_id || 2; 

        const [result] = await db.query(
            `INSERT INTO incidents (user_id, type, latitude, longitude, description, status) 
             VALUES (?, ?, ?, ?, ?, 'Pending Verification')`,
            [defaultUserId, type, latitude, longitude, description || '']
        );

        res.status(201).json({
            message: 'Incident reported successfully!',
            incidentId: result.insertId
        });
    } catch (err) {
        console.error('Error inserting incident:', err);
        res.status(500).json({ error: 'Failed to save incident' });
    }
});

// 4. ADMIN: UPDATE INCIDENT STATUS & ADJUST TRUST SCORE
app.put('/api/incidents/:id/status', async (req, res) => {
    const { status } = req.body;
    const incidentId = req.params.id;

    if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status value' });
    }

    try {
        const [incidents] = await db.query('SELECT user_id FROM incidents WHERE incident_id = ?', [incidentId]);
        if (incidents.length === 0) return res.status(404).json({ error: 'Incident not found' });
        
        const reporterId = incidents[0].user_id;

        await db.query('UPDATE incidents SET status = ? WHERE incident_id = ?', [status, incidentId]);

        if (status === 'Approved') {
            await db.query('UPDATE users SET trust_score = trust_score + 5 WHERE user_id = ?', [reporterId]);
        } else if (status === 'Rejected') {
            await db.query('UPDATE users SET trust_score = GREATEST(0, trust_score - 2) WHERE user_id = ?', [reporterId]);
        }

        res.json({ message: `Incident successfully marked as ${status}!` });
    } catch (err) {
        console.error('Error updating status:', err);
        res.status(500).json({ error: 'Failed to update incident status' });
    }
});

// 5. UPVOTE AN INCIDENT
app.post('/api/incidents/:id/upvote', async (req, res) => {
    const incidentId = req.params.id;
    const userId = req.body.user_id || 2;

    try {
        const [result] = await db.query(
            'INSERT IGNORE INTO upvotes (user_id, incident_id) VALUES (?, ?)',
            [userId, incidentId]
        );

        if (result.affectedRows === 0) {
            return res.status(400).json({ message: 'You have already upvoted this incident!' });
        }

        res.json({ message: 'Incident upvoted successfully!' });
    } catch (err) {
        console.error('Error upvoting incident:', err);
        res.status(500).json({ error: 'Failed to register upvote' });
    }
});

// Start Server on Port 5000
const PORT = 5000;
app.listen(PORT, () => {
    console.log(`🚀 RoadPulse Backend Server running on http://localhost:${PORT}`);
});
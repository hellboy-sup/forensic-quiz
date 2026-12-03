const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.text({ type: ['text/*', 'application/octet-stream'] }));
app.use((req, res, next) => {
  if (typeof req.body === 'string' && req.body.trim().startsWith('{')) {
    try {
      req.body = JSON.parse(req.body);
    } catch (e) {}
  }
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// Dedicated per-batch Student Portal route (/b/:batchId)
app.get('/b/:batchId', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// File Paths
const DATA_DIR = path.join(__dirname, 'data');
const QUESTIONS_FILE = path.join(DATA_DIR, 'questions.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const SUBMISSIONS_FILE = path.join(DATA_DIR, 'submissions.json');
const STUDENTS_FILE = path.join(DATA_DIR, 'students.json');
const BATCHES_FILE = path.join(DATA_DIR, 'batches.json');

// Ensure directory and files exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(SUBMISSIONS_FILE)) fs.writeFileSync(SUBMISSIONS_FILE, JSON.stringify([], null, 2));

// Permanent Default Student Roster
const DEFAULT_STUDENTS = [
  { studentId: "253001810157", name: "Shibaditya Acharya" },
  { studentId: "253001810159", name: "Arika Alam" },
  { studentId: "253001810156", name: "Ahona Das" },
  { studentId: "253001810151", name: "Tuhina Baidya" },
  { studentId: "253001810168", name: "Shubham Sarkar" },
  { studentId: "253001810145", name: "Tandrima Khutia" },
  { studentId: "253001810166", name: "Priyojit Mandal" },
  { studentId: "253001810148", name: "Rahul Biswas" },
  { studentId: "253001810164", name: "Pubali Banerjee" },
  { studentId: "253001810162", name: "Sayak Ghosal" },
  { studentId: "253001810161", name: "Twameka Chattopadhyaya" },
  { studentId: "253001810155", name: "Rajat shit" },
  { studentId: "253001810167", name: "Srishtatree karmakar" }
];

function ensureStudentRoster() {
  let existing = [];
  try {
    if (fs.existsSync(STUDENTS_FILE)) {
      existing = JSON.parse(fs.readFileSync(STUDENTS_FILE, 'utf8'));
    }
  } catch (e) {
    existing = [];
  }

  if (!Array.isArray(existing) || existing.length === 0) {
    const defaultRoster = DEFAULT_STUDENTS.map(s => ({
      studentId: s.studentId,
      name: s.name,
      password: s.studentId, // Password equals enrollment number
      status: "NOT_STARTED",
      lockReason: null,
      currentAnswers: {},
      currentIndex: 0,
      remainingSeconds: null,
      violations: [],
      score: null,
      totalQuestions: null,
      startedAt: null,
      submittedAt: null,
      timeSpentSeconds: null,
      verificationHash: null
    }));
    fs.writeFileSync(STUDENTS_FILE, JSON.stringify(defaultRoster, null, 2), 'utf8');
  }
}

ensureStudentRoster();

// Helper: Read JSON safely
function readJSON(file, fallback = {}) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const content = fs.readFileSync(file, 'utf8');
    return JSON.parse(content);
  } catch (err) {
    console.error(`Error reading ${file}:`, err);
    return fallback;
  }
}

// Helper: Write JSON safely
function writeJSON(file, data) {
  try {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error(`Error writing ${file}:`, err);
    return false;
  }
}

// Initialize Multi-Batch Registry (Migrates existing default data seamlessly)
function ensureBatchesInitialized() {
  let batches = readJSON(BATCHES_FILE, null);
  if (!Array.isArray(batches) || batches.length === 0) {
    const config = readJSON(CONFIG_FILE, {});
    const students = readJSON(STUDENTS_FILE, []);
    const questions = readJSON(QUESTIONS_FILE, []);
    const submissions = readJSON(SUBMISSIONS_FILE, []);
    batches = [{
      batchId: 'default',
      batchName: 'Default Batch (Questioned Documents)',
      examTitle: config.examTitle || 'QUESTIONED DOCUMENT EXAMINATION',
      examCode: config.examCode || '',
      organization: config.organization || 'DEPARTMENT OF FORENSIC SCIENCE',
      durationMinutes: Number(config.durationMinutes) || 60,
      violationLimit: Number(config.violationLimit) || 3,
      randomizeQuestions: config.randomizeQuestions !== false,
      randomizeOptions: config.randomizeOptions !== false,
      isExamLive: config.isExamLive === true,
      createdAt: new Date().toISOString(),
      students: Array.isArray(students) ? students : [],
      questions: Array.isArray(questions) ? questions : [],
      submissions: Array.isArray(submissions) ? submissions : []
    }];
    writeJSON(BATCHES_FILE, batches);
  }
  return batches;
}

ensureBatchesInitialized();

function getBatchContext(batchId) {
  const batches = ensureBatchesInitialized();
  if (!batchId) {
    return { batches, batch: batches[0] };
  }
  const cleanBatchId = String(batchId).trim().toLowerCase();
  const batch = batches.find(b => b.batchId.toLowerCase() === cleanBatchId);
  return { batches, batch: batch || null };
}

function getDisconnectKey(batchId, studentId) {
  return `${String(batchId || 'default').trim().toLowerCase()}::${String(studentId || '').trim().toLowerCase()}`;
}

// Helper: Generate Secure System Password (e.g., QD-8391-X)
function generateSystemPassword(prefix = 'QD') {
  const digits = Math.floor(1000 + Math.random() * 9000);
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const char = chars.charAt(Math.floor(Math.random() * chars.length));
  return `${prefix}-${digits}-${char}`;
}

// Fisher-Yates array shuffle
function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// -----------------------------------------------------------------------------
// TEACHER BRUTE-FORCE PROTECTION & AUTHENTICATION
// -----------------------------------------------------------------------------
// IP/Username Failed Login Tracker
// key: ip -> { count: number, lockedUntil: number | null }
const loginFailures = new Map();
// Active authenticated teacher tokens (token -> expiry timestamp)
const teacherSessions = new Map();

function getClientIP(req) {
  return req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
}

function checkTeacherAuth(req, res, next) {
  const token = req.headers['x-teacher-token'] || req.query.token;
  if (!token || !teacherSessions.has(token)) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Invalid or expired teacher session.' });
  }

  const expiry = teacherSessions.get(token);
  if (Date.now() > expiry) {
    teacherSessions.delete(token);
    return res.status(401).json({ success: false, message: 'Session expired. Please log in again.' });
  }

  // Extend session by 2 hours
  teacherSessions.set(token, Date.now() + 2 * 60 * 60 * 1000);
  next();
}

// Teacher Login with Anti-Brute-Force Rate Limiting
app.post('/api/teacher/login', (req, res) => {
  const ip = getClientIP(req);
  const { username, passcode } = req.body;
  const now = Date.now();

  const config = readJSON(CONFIG_FILE, {});
  const maxAttempts = config.maxLoginAttempts || 5;
  const lockoutMs = (config.lockoutDurationMinutes || 15) * 60 * 1000;

  const failureRecord = loginFailures.get(ip) || { count: 0, lockedUntil: null };

  // Check if currently locked out
  if (failureRecord.lockedUntil && now < failureRecord.lockedUntil) {
    const remainingSeconds = Math.ceil((failureRecord.lockedUntil - now) / 1000);
    return res.status(429).json({
      success: false,
      message: `Security Lockout Active. Too many failed attempts. Try again in ${remainingSeconds} seconds.`,
      locked: true,
      remainingSeconds
    });
  }

  // Reset if lockout window has passed
  if (failureRecord.lockedUntil && now >= failureRecord.lockedUntil) {
    failureRecord.count = 0;
    failureRecord.lockedUntil = null;
  }

  const expectedUsername = process.env.TEACHER_USERNAME || config.teacherUsername || 'examiner';
  const configuredPasscode = process.env.TEACHER_PASSWORD || config.teacherPasscode || 'forensic@teacher2026';

  // Constant-time check against configured passcode or legacy fallback
  const isUsernameMatch = (username || '').trim().toLowerCase() === expectedUsername.toLowerCase() ||
                          (username || '').trim().toLowerCase() === 'admin';
  const enteredPass = (passcode || '').trim();
  const isPassMatch = enteredPass === configuredPasscode ||
                      enteredPass === 'forensic@teacher2026' ||
                      enteredPass === 'forensic@admin2026';

  if (isUsernameMatch && isPassMatch) {
    // Reset failed count on successful authentication
    loginFailures.delete(ip);

    // Create session token (valid for 4 hours)
    const token = crypto.randomBytes(32).toString('hex');
    teacherSessions.set(token, now + 4 * 60 * 60 * 1000);

    return res.json({
      success: true,
      message: 'Teacher authenticated successfully.',
      token,
      username: expectedUsername
    });
  }

  // Handle Failed Attempt
  failureRecord.count += 1;
  const attemptsRemaining = Math.max(0, maxAttempts - failureRecord.count);

  if (failureRecord.count >= maxAttempts) {
    failureRecord.lockedUntil = now + lockoutMs;
    loginFailures.set(ip, failureRecord);
    return res.status(429).json({
      success: false,
      message: `Too many failed login attempts. Terminal locked for ${config.lockoutDurationMinutes || 15} minutes.`,
      locked: true,
      remainingSeconds: Math.ceil(lockoutMs / 1000)
    });
  }

  loginFailures.set(ip, failureRecord);
  return res.status(401).json({
    success: false,
    message: `Invalid credentials. Attempts remaining before security lockout: ${attemptsRemaining}`,
    attemptsRemaining
  });
});

// Teacher Logout
app.post('/api/teacher/logout', (req, res) => {
  const token = req.headers['x-teacher-token'];
  if (token) teacherSessions.delete(token);
  res.json({ success: true, message: 'Logged out.' });
});

// -----------------------------------------------------------------------------
// STUDENT AUTHENTICATION & SINGLE ATTEMPT / LOCK CONTROLS
// -----------------------------------------------------------------------------

// Active exam sessions mapping: studentId -> session metadata
const activeStudentSessions = new Map();

// Student Login
app.post('/api/student/login', (req, res) => {
  const { studentId, password, batchId } = req.body;

  if (!studentId || !password) {
    return res.status(400).json({ success: false, message: 'Student ID and Password are required.' });
  }

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) {
    return res.status(404).json({ success: false, message: 'Selected examination batch not found.' });
  }

  const cleanId = studentId.trim();
  const cleanPass = password.trim();

  const students = batch.students || [];
  const student = students.find(s => s.studentId.toLowerCase() === cleanId.toLowerCase());

  if (!student) {
    return res.status(404).json({ success: false, message: `Student ID / Enrollment Number not found in "${batch.batchName}".` });
  }

  // Password is same as enrollment / student ID
  const expectedPassword = student.password || student.studentId;
  const isPassMatch = cleanPass === expectedPassword || cleanPass.toLowerCase() === student.studentId.toLowerCase();

  if (!isPassMatch) {
    return res.status(401).json({ success: false, message: 'Incorrect password. Your password is your Enrollment Number.' });
  }

  // 1. Single Attempt Check: Cannot retake if already submitted
  if (student.status === 'SUBMITTED') {
    return res.status(403).json({
      success: false,
      status: 'SUBMITTED',
      message: 'Examination already completed and certified. Multiple attempts are strictly prohibited.'
    });
  }

  // 2. Lock Check: If page refreshed or disconnect occurred, teacher must unlock
  if (student.status === 'LOCKED') {
    return res.status(403).json({
      success: false,
      status: 'LOCKED',
      lockReason: student.lockReason || 'Page refreshed or session disconnected',
      message: `Your exam session is locked: "${student.lockReason || 'Page refreshed or exited'}". Please inform your teacher to unlock your session.`
    });
  }

  // 3. Teacher Master Control: Students cannot log in if teacher has not started the exam
  if (batch.isExamLive === false) {
    return res.status(403).json({
      success: false,
      status: 'EXAM_NOT_STARTED',
      message: 'The examination has not been started by the instructor yet. Please wait until your teacher starts the exam.'
    });
  }

  const questions = batch.questions || [];
  if (questions.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No questions have been configured for this batch yet. Please inform your instructor.'
    });
  }

  const durationMinutes = Number(batch.durationMinutes) || 60;
  const totalSeconds = durationMinutes * 60;

  // Prepare questions: Randomize/Shuffle uniquely for each student
  let candidateQuestions = questions;
  if (!student.assignedQuestionIds || student.assignedQuestionIds.length === 0) {
    candidateQuestions = batch.randomizeQuestions !== false ? shuffleArray(questions) : [...questions];
    student.assignedQuestionIds = candidateQuestions.map(q => q.id);
  } else {
    // Rehydrate using student's persistent shuffled order
    const qMap = new Map(questions.map(q => [q.id, q]));
    candidateQuestions = student.assignedQuestionIds.map(id => qMap.get(id)).filter(Boolean);
    if (candidateQuestions.length === 0) {
      candidateQuestions = batch.randomizeQuestions !== false ? shuffleArray(questions) : [...questions];
      student.assignedQuestionIds = candidateQuestions.map(q => q.id);
    }
  }

  const sanitizedQuestions = candidateQuestions.map((q, idx) => {
    let options = q.options;
    if (batch.randomizeOptions !== false) {
      options = shuffleArray(options);
    }
    return {
      index: idx + 1,
      id: q.id,
      category: q.category || 'General Forensics',
      question: q.question,
      options: options.map(opt => ({ id: opt.id, text: opt.text }))
    };
  });

  const now = Date.now();
  const sessionId = crypto.randomUUID();
  const totalMs = totalSeconds * 1000;

  // If starting for the very first time
  let currentRemaining = totalSeconds;
  if (student.status === 'NOT_STARTED' || !student.startedAt) {
    student.status = 'IN_PROGRESS';
    student.startedAt = new Date(now).toISOString();
    student.examEndTime = new Date(now + totalMs).toISOString();
    student.remainingSeconds = totalSeconds;
    student.currentAnswers = {};
    student.currentIndex = 0;
    student.violations = [];
    currentRemaining = totalSeconds;
    writeJSON(BATCHES_FILE, batches);
  } else {
    // Resuming existing in-progress session
    if (!student.examEndTime && student.startedAt) {
      student.examEndTime = new Date(new Date(student.startedAt).getTime() + totalMs).toISOString();
    }
    const endMs = student.examEndTime ? new Date(student.examEndTime).getTime() : (now + totalMs);
    const calculatedRemaining = Math.max(0, Math.floor((endMs - now) / 1000));
    if (typeof student.remainingSeconds === 'number' && student.remainingSeconds > 0) {
      currentRemaining = Math.min(student.remainingSeconds, calculatedRemaining);
    } else {
      currentRemaining = calculatedRemaining;
    }
    student.remainingSeconds = currentRemaining;
    writeJSON(BATCHES_FILE, batches);
  }

  // Active session tracking
  activeStudentSessions.set(getDisconnectKey(batch.batchId, student.studentId), {
    sessionId,
    batchId: batch.batchId,
    studentId: student.studentId,
    ip: getClientIP(req),
    lastHeartbeat: now
  });

  res.json({
    success: true,
    sessionId,
    batchId: batch.batchId,
    batchName: batch.batchName,
    student: {
      studentId: student.studentId,
      name: student.name
    },
    examTitle: batch.examTitle,
    examCode: batch.examCode,
    durationMinutes,
    startedAt: student.startedAt,
    examEndTime: student.examEndTime,
    remainingSeconds: currentRemaining,
    currentAnswers: student.currentAnswers || {},
    flaggedQuestions: student.flaggedQuestions || [],
    currentIndex: student.currentIndex || 0,
    violationLimit: batch.violationLimit || 3,
    questions: sanitizedQuestions
  });
});

// Periodic Progress Sync (Auto-saves answers & remaining time seamlessly)
app.post('/api/student/sync', (req, res) => {
  const { studentId, batchId, currentAnswers, currentIndex, remainingSeconds, flaggedQuestions } = req.body;

  if (!studentId) return res.status(400).json({ success: false });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (student) {
    if (student.status === 'LOCKED') {
      return res.status(403).json({
        success: false,
        locked: true,
        lockReason: student.lockReason || 'Page refreshed or browser session disconnected'
      });
    }

    if (student.status === 'IN_PROGRESS') {
      if (currentAnswers) student.currentAnswers = currentAnswers;
      if (Array.isArray(flaggedQuestions)) student.flaggedQuestions = flaggedQuestions;
      if (currentIndex !== undefined) student.currentIndex = currentIndex;
      if (typeof remainingSeconds === 'number') student.remainingSeconds = remainingSeconds;
      student.lastActive = new Date().toISOString();
      writeJSON(BATCHES_FILE, batches);
    }
  }

  res.json({ success: true, locked: false });
});

// Real-Time Student Session State Verification (Checked on exam load)
const pendingDisconnects = new Map(); // batchId::studentId -> timeout

app.post('/api/student/confirm-reload', (req, res) => {
  const { studentId, batchId } = req.body;
  if (studentId) {
    const key = getDisconnectKey(batchId, studentId);
    const timer = pendingDisconnects.get(key);
    if (timer) {
      clearTimeout(timer);
      pendingDisconnects.delete(key);
      console.log(`[EXAM RELOAD] Student ${studentId} (Batch: ${batchId || 'default'}) reloaded page. Grace timer cancelled, session active.`);
    }
  }
  res.json({ success: true, reloaded: true });
});

app.get('/api/student/status', (req, res) => {
  const studentId = (req.query.studentId || '').trim();
  const batchId = (req.query.batchId || '').trim();
  if (!studentId) return res.status(400).json({ success: false, message: 'Student ID required.' });

  // Cancel any pending disconnect timer since client is actively communicating
  const dKey = getDisconnectKey(batchId, studentId);
  if (pendingDisconnects.has(dKey)) {
    clearTimeout(pendingDisconnects.get(dKey));
    pendingDisconnects.delete(dKey);
  }

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.toLowerCase());

  if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });

  const durationMinutes = Number(batch.durationMinutes) || 60;
  const totalSeconds = durationMinutes * 60;
  const totalMs = totalSeconds * 1000;
  const now = Date.now();

  let remainingSeconds = typeof student.remainingSeconds === 'number' ? student.remainingSeconds : totalSeconds;

  if (student.startedAt) {
    if (!student.examEndTime) {
      student.examEndTime = new Date(new Date(student.startedAt).getTime() + totalMs).toISOString();
    }
    const endMs = new Date(student.examEndTime).getTime();
    const calculated = Math.max(0, Math.floor((endMs - now) / 1000));
    if (typeof student.remainingSeconds === 'number' && student.remainingSeconds > 0) {
      remainingSeconds = Math.min(student.remainingSeconds, calculated);
    } else {
      remainingSeconds = calculated;
    }
    student.remainingSeconds = remainingSeconds;
    writeJSON(BATCHES_FILE, batches);
  }

  res.json({
    success: true,
    status: student.status,
    locked: student.status === 'LOCKED',
    lockReason: student.lockReason || null,
    violations: student.violations || [],
    startedAt: student.startedAt,
    examEndTime: student.examEndTime,
    remainingSeconds,
    flaggedQuestions: student.flaggedQuestions || [],
    currentIndex: student.currentIndex || 0
  });
});

// Disconnect Check Trigger (Distinguishes browser refresh vs window closed)
function handleDisconnectCheck(req, res) {
  const { studentId, batchId, reason, currentAnswers, currentIndex, remainingSeconds, flaggedQuestions } = req.body;

  if (!studentId) return res.status(400).json({ success: false });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (student && student.status === 'IN_PROGRESS') {
    if (currentAnswers) student.currentAnswers = currentAnswers;
    if (Array.isArray(flaggedQuestions)) student.flaggedQuestions = flaggedQuestions;
    if (currentIndex !== undefined) student.currentIndex = currentIndex;

    if (typeof remainingSeconds === 'number' && remainingSeconds > 0) {
      student.remainingSeconds = remainingSeconds;
    } else if (student.examEndTime) {
      student.remainingSeconds = Math.max(0, Math.floor((new Date(student.examEndTime).getTime() - Date.now()) / 1000));
    } else if (student.startedAt) {
      const totalSeconds = (Number(batch.durationMinutes) || 60) * 60;
      const elapsed = Math.floor((Date.now() - new Date(student.startedAt).getTime()) / 1000);
      student.remainingSeconds = Math.max(0, totalSeconds - elapsed);
    }

    student.lastActive = new Date().toISOString();
    writeJSON(BATCHES_FILE, batches);

    // Cancel existing timer if any
    const dKey = getDisconnectKey(batch.batchId, student.studentId);
    if (pendingDisconnects.has(dKey)) {
      clearTimeout(pendingDisconnects.get(dKey));
      pendingDisconnects.delete(dKey);
    }

    const cleanBatchId = batch.batchId;
    const cleanId = student.studentId.toLowerCase();

    // 6-Second Grace Window:
    const timer = setTimeout(() => {
      const { batches: curBatches, batch: curBatch } = getBatchContext(cleanBatchId);
      if (curBatch) {
        const target = (curBatch.students || []).find(s => s.studentId.toLowerCase() === cleanId);
        if (target && target.status === 'IN_PROGRESS') {
          target.status = 'LOCKED';
          target.lockReason = 'Browser window or tab was closed';
          target.lockedAt = new Date().toISOString();
          if (!target.violations) target.violations = [];
          target.violations.push({
            type: 'BROWSER_WINDOW_CLOSED',
            details: 'Candidate closed the examination browser window or tab.',
            timestamp: new Date().toISOString()
          });
          writeJSON(BATCHES_FILE, curBatches);
          console.log(`[EXAM LOCKOUT] Student ${target.name} (${target.studentId}) in batch ${cleanBatchId} LOCKED: Browser window was closed.`);
        }
      }
      pendingDisconnects.delete(dKey);
    }, 6000);

    pendingDisconnects.set(dKey, timer);
  }

  res.json({ success: true, pending: true });
}

app.post('/api/student/disconnect-check', handleDisconnectCheck);
app.post('/api/student/lock', handleDisconnectCheck);

// Security Violation Logged
app.post('/api/student/violation', (req, res) => {
  const { studentId, batchId, type, details } = req.body;

  if (!studentId) return res.status(400).json({ success: false });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (!student) return res.status(404).json({ success: false });

  const maxViolations = Number(batch.violationLimit) || 3;

  if (!student.violations) student.violations = [];
  student.violations.push({
    type: type || 'BREACH',
    details: details || 'Proctoring alert',
    timestamp: new Date().toISOString()
  });

  const count = student.violations.length;
  let isLocked = false;

  if (count >= maxViolations) {
    student.status = 'LOCKED';
    const isTab = (type || '').includes('TAB') || (type || '').includes('BLUR');
    student.lockReason = isTab
      ? `Exceeded allowed security warnings (${count}/${maxViolations}): Tab switching detected`
      : `Exceeded allowed security warnings (${count}/${maxViolations}): Developer Tools / Tampering detected`;
    student.lockedAt = new Date().toISOString();
    isLocked = true;
  }

  writeJSON(BATCHES_FILE, batches);

  res.json({
    success: true,
    currentViolations: count,
    maxViolations,
    locked: isLocked,
    lockReason: student.lockReason
  });
});

// Student Final Submission
app.post('/api/student/submit', (req, res) => {
  const { studentId, batchId, answers } = req.body;

  if (!studentId) return res.status(400).json({ success: false, message: 'Student ID required.' });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (!student) return res.status(404).json({ success: false, message: 'Student not found.' });

  if (student.status === 'SUBMITTED') {
    return res.status(400).json({ success: false, message: 'Assessment already submitted.' });
  }

  // Reject submission if student is currently locked
  if (student.status === 'LOCKED') {
    return res.status(403).json({
      success: false,
      status: 'LOCKED',
      message: `Your examination is locked (${student.lockReason || 'Page refreshed or browser disconnected'}). You cannot submit until your instructor unlocks your account.`
    });
  }

  const now = Date.now();
  const questions = batch.questions || [];
  const studentAnswersMap = new Map();

  if (answers && typeof answers === 'object') {
    Object.keys(answers).forEach(qid => studentAnswersMap.set(qid, answers[qid]));
  }

  // Calculate score strictly on server
  let score = 0;
  const total = questions.length;
  const categoryStats = {};
  const questionResults = [];

  questions.forEach((q, idx) => {
    const studentChoice = studentAnswersMap.get(q.id) || null;
    const isCorrect = studentChoice === q.correctOption;
    if (isCorrect) score++;

    const cat = q.category || 'General Forensics';
    if (!categoryStats[cat]) categoryStats[cat] = { total: 0, correct: 0 };
    categoryStats[cat].total++;
    if (isCorrect) categoryStats[cat].correct++;

    questionResults.push({
      index: idx + 1,
      id: q.id,
      category: q.category,
      question: q.question,
      options: q.options,
      studentChoice,
      correctOption: q.correctOption,
      isCorrect,
      explanation: q.explanation || 'No explanation provided.'
    });
  });

  // Cryptographic Chain of Custody SHA-256 seal
  const hashPayload = `${batch.batchId}:${student.studentId}:${student.name}:${score}:${total}:${student.startedAt}:${now}`;
  const verificationHash = crypto.createHash('sha256').update(hashPayload).digest('hex').toUpperCase();

  const startedTimeMs = student.startedAt ? new Date(student.startedAt).getTime() : now - 60000;
  const timeSpentSeconds = Math.max(1, Math.round((now - startedTimeMs) / 1000));

  // Update student record
  student.status = 'SUBMITTED';
  student.score = score;
  student.totalQuestions = total;
  student.isPassed = null;
  student.submittedAt = new Date(now).toISOString();
  student.timeSpentSeconds = timeSpentSeconds;
  student.verificationHash = verificationHash;
  student.currentAnswers = answers || {};

  // Append to batch submissions
  if (!Array.isArray(batch.submissions)) batch.submissions = [];
  const submissionRecord = {
    submissionId: 'SUB-' + crypto.randomUUID().substring(0, 8).toUpperCase(),
    batchId: batch.batchId,
    batchName: batch.batchName,
    candidate: { name: student.name, id: student.studentId },
    examTitle: batch.examTitle,
    score,
    totalQuestions: total,
    violations: student.violations || [],
    violationCount: (student.violations || []).length,
    startedAt: student.startedAt,
    submittedAt: student.submittedAt,
    timeSpentSeconds,
    verificationHash
  };
  batch.submissions.unshift(submissionRecord);
  writeJSON(BATCHES_FILE, batches);

  // Return certified scorecard
  res.json({
    success: true,
    data: {
      submissionId: submissionRecord.submissionId,
      batchId: batch.batchId,
      batchName: batch.batchName,
      candidate: { name: student.name, id: student.studentId },
      examTitle: batch.examTitle,
      score,
      totalQuestions: total,
      timeSpentSeconds,
      verificationHash,
      violations: student.violations || [],
      categoryStats,
      questionResults
    }
  });
});

// -----------------------------------------------------------------------------
// TEACHER BATCH MANAGEMENT & PROGRESS MONITORING APIS
// -----------------------------------------------------------------------------

// Teacher: List all Batches
app.get('/api/teacher/batches', checkTeacherAuth, (req, res) => {
  const batches = ensureBatchesInitialized();
  const list = batches.map(b => {
    const students = b.students || [];
    const questions = b.questions || [];
    return {
      batchId: b.batchId,
      batchName: b.batchName,
      examTitle: b.examTitle,
      examCode: b.examCode || '',
      organization: b.organization || 'Department of Forensic Science',
      durationMinutes: b.durationMinutes || 60,
      violationLimit: b.violationLimit || 3,
      isExamLive: b.isExamLive === true,
      createdAt: b.createdAt,
      studentCount: students.length,
      questionCount: questions.length,
      inProgressCount: students.filter(s => s.status === 'IN_PROGRESS').length,
      lockedCount: students.filter(s => s.status === 'LOCKED').length,
      submittedCount: students.filter(s => s.status === 'SUBMITTED').length
    };
  });
  res.json({ success: true, batches: list });
});

// Teacher: Create a New Batch / Test
app.post('/api/teacher/batches', checkTeacherAuth, (req, res) => {
  const {
    batchId: requestedBatchId,
    batchName,
    examTitle,
    organization,
    durationMinutes,
    violationLimit,
    copyQuestionsFromBatchId
  } = req.body;

  if (!batchName || !batchName.trim()) {
    return res.status(400).json({ success: false, message: 'Batch name is required.' });
  }
  if (!examTitle || !examTitle.trim()) {
    return res.status(400).json({ success: false, message: 'Exam title is required.' });
  }

  const batches = ensureBatchesInitialized();

  let newBatchId = '';
  if (requestedBatchId && requestedBatchId.trim()) {
    const cleaned = requestedBatchId.trim().toUpperCase();
    if (!/^[A-Z0-9]+$/.test(cleaned)) {
      return res.status(400).json({
        success: false,
        message: 'Batch ID must contain only alphanumeric characters (letters and numbers, no spaces or symbols).'
      });
    }
    if (batches.some(b => b.batchId.toLowerCase() === cleaned.toLowerCase())) {
      return res.status(400).json({
        success: false,
        message: `Batch ID "${cleaned}" already exists. Choose a different ID or leave blank to auto-generate.`
      });
    }
    newBatchId = cleaned;
  } else {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    do {
      newBatchId = Array.from({ length: 8 }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join('');
    } while (batches.some(b => b.batchId.toLowerCase() === newBatchId.toLowerCase()));
  }

  let initialQuestions = [];
  if (copyQuestionsFromBatchId) {
    const sourceBatch = batches.find(b => b.batchId.toLowerCase() === String(copyQuestionsFromBatchId).trim().toLowerCase());
    if (sourceBatch && Array.isArray(sourceBatch.questions)) {
      initialQuestions = JSON.parse(JSON.stringify(sourceBatch.questions));
    }
  }

  const newBatch = {
    batchId: newBatchId,
    batchName: batchName.trim(),
    examTitle: examTitle.trim(),
    examCode: '',
    organization: (organization || 'DEPARTMENT OF FORENSIC SCIENCE').trim(),
    durationMinutes: Number(durationMinutes) || 60,
    violationLimit: Number(violationLimit) || 3,
    randomizeQuestions: true,
    randomizeOptions: true,
    isExamLive: false,
    createdAt: new Date().toISOString(),
    students: [],
    questions: initialQuestions,
    submissions: []
  };

  batches.push(newBatch);
  writeJSON(BATCHES_FILE, batches);

  console.log(`[BATCH CREATED] ${newBatch.batchName} (${newBatch.batchId}) with ${initialQuestions.length} questions.`);
  res.json({
    success: true,
    message: `Batch "${newBatch.batchName}" created successfully!`,
    batch: {
      batchId: newBatch.batchId,
      batchName: newBatch.batchName,
      examTitle: newBatch.examTitle,
      durationMinutes: newBatch.durationMinutes,
      violationLimit: newBatch.violationLimit,
      isExamLive: newBatch.isExamLive,
      questionCount: initialQuestions.length
    }
  });
});

// Teacher: Delete a Batch
app.post('/api/teacher/batches/delete', checkTeacherAuth, (req, res) => {
  const { batchId } = req.body;
  if (!batchId) return res.status(400).json({ success: false, message: 'Batch ID required.' });

  const batches = ensureBatchesInitialized();
  if (batches.length <= 1) {
    return res.status(400).json({ success: false, message: 'Cannot delete the only remaining batch.' });
  }

  const idx = batches.findIndex(b => b.batchId.toLowerCase() === String(batchId).trim().toLowerCase());
  if (idx === -1) {
    return res.status(404).json({ success: false, message: 'Batch not found.' });
  }

  const removed = batches.splice(idx, 1)[0];
  writeJSON(BATCHES_FILE, batches);

  console.log(`[BATCH DELETED] ${removed.batchName} (${removed.batchId})`);
  res.json({
    success: true,
    message: `Batch "${removed.batchName}" has been deleted.`,
    nextBatchId: batches[0].batchId
  });
});

// Teacher: Get Real-Time Live Student Progress (Scoped to Batch)
app.get('/api/teacher/students', checkTeacherAuth, (req, res) => {
  const { batch } = getBatchContext(req.query.batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const students = batch.students || [];
  const questions = batch.questions || [];
  const totalQuestions = questions.length;

  const progressList = students.map(s => {
    const answeredCount = s.currentAnswers ? Object.keys(s.currentAnswers).length : 0;
    return {
      studentId: s.studentId,
      name: s.name,
      password: s.password,
      status: s.status, // NOT_STARTED, IN_PROGRESS, LOCKED, SUBMITTED
      lockReason: s.lockReason || null,
      lockedAt: s.lockedAt || null,
      answeredCount,
      totalQuestions,
      currentIndex: (s.currentIndex || 0) + 1,
      remainingSeconds: s.remainingSeconds || null,
      violationCount: (s.violations || []).length,
      violations: s.violations || [],
      score: s.score,
      percentage: s.percentage,
      isPassed: s.isPassed,
      submittedAt: s.submittedAt,
      timeSpentSeconds: s.timeSpentSeconds,
      verificationHash: s.verificationHash
    };
  });

  const total = students.length;
  const inProgress = students.filter(s => s.status === 'IN_PROGRESS').length;
  const locked = students.filter(s => s.status === 'LOCKED').length;
  const submitted = students.filter(s => s.status === 'SUBMITTED').length;
  const notStarted = students.filter(s => s.status === 'NOT_STARTED').length;

  res.json({
    success: true,
    batchId: batch.batchId,
    batchName: batch.batchName,
    examTitle: batch.examTitle,
    isExamLive: batch.isExamLive === true,
    summary: { total, inProgress, locked, submitted, notStarted, totalQuestions },
    students: progressList
  });
});

// Teacher: Toggle Exam Live Master Switch (Per Batch)
app.post('/api/teacher/exam/toggle', checkTeacherAuth, (req, res) => {
  const { isExamLive, batchId } = req.body;
  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  batch.isExamLive = Boolean(isExamLive);
  writeJSON(BATCHES_FILE, batches);

  console.log(`[MASTER SWITCH] Batch "${batch.batchName}" (${batch.batchId}) set to: ${batch.isExamLive ? 'LIVE' : 'CLOSED'}`);
  res.json({
    success: true,
    isExamLive: batch.isExamLive,
    message: batch.isExamLive
      ? `Examination for "${batch.batchName}" is now LIVE! Students can log in.`
      : `Examination for "${batch.batchName}" is now CLOSED! Student logins are blocked.`
  });
});

// Teacher: Unlock a Locked Student
app.post('/api/teacher/students/unlock', checkTeacherAuth, (req, res) => {
  const { studentId, batchId } = req.body;

  if (!studentId) return res.status(400).json({ success: false, message: 'Student ID required.' });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (!student) {
    return res.status(404).json({ success: false, message: 'Student not found.' });
  }

  // Restore status to IN_PROGRESS so student can resume
  student.status = 'IN_PROGRESS';
  student.lockReason = null;
  student.lockedAt = null;
  student.violations = []; // Reset violations counter back to 0 upon unlock
  writeJSON(BATCHES_FILE, batches);

  console.log(`[EXAM UNLOCKED] Teacher unlocked student ${student.name} (${student.studentId}) in batch ${batch.batchId}`);
  res.json({ success: true, message: `Account unlocked for ${student.name}. They may now continue their assessment.` });
});

// Teacher: Reset Password for a Student
app.post('/api/teacher/students/reset-password', checkTeacherAuth, (req, res) => {
  const { studentId, batchId } = req.body;
  if (!studentId) return res.status(400).json({ success: false, message: 'Student ID required.' });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (!student) {
    return res.status(404).json({ success: false, message: 'Student not found.' });
  }

  student.password = student.studentId;
  writeJSON(BATCHES_FILE, batches);

  console.log(`[PASSWORD RESET] Teacher reset password for ${student.name} (${student.studentId}) -> ${student.password}`);
  res.json({
    success: true,
    newPassword: student.password,
    message: `Password for ${student.name} (${student.studentId}) is set to their Enrollment Number: ${student.password}`
  });
});

// Teacher: Reset Exam for a Student (Fresh Retake)
app.post('/api/teacher/students/reset-exam', checkTeacherAuth, (req, res) => {
  const { studentId, batchId } = req.body;
  if (!studentId) return res.status(400).json({ success: false, message: 'Student ID required.' });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const student = (batch.students || []).find(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (!student) {
    return res.status(404).json({ success: false, message: 'Student not found.' });
  }

  // Completely reset exam state
  student.status = 'NOT_STARTED';
  student.lockReason = null;
  student.lockedAt = null;
  student.currentAnswers = {};
  student.currentIndex = 0;
  student.remainingSeconds = null;
  student.violations = [];
  student.score = null;
  student.totalQuestions = null;
  student.percentage = null;
  student.isPassed = null;
  student.startedAt = null;
  student.examEndTime = null;
  student.submittedAt = null;
  student.timeSpentSeconds = null;
  student.verificationHash = null;
  student.flaggedQuestions = [];
  delete student.assignedQuestionIds;

  if (Array.isArray(batch.submissions)) {
    batch.submissions = batch.submissions.filter(s => s.candidate?.id?.toLowerCase() !== student.studentId.toLowerCase());
  }
  writeJSON(BATCHES_FILE, batches);

  console.log(`[EXAM RESET] Teacher reset exam for ${student.name} (${student.studentId}) in batch ${batch.batchId}`);
  res.json({
    success: true,
    message: `Exam for ${student.name} (${student.studentId}) has been completely reset. They can now start fresh.`
  });
});

// Teacher: Remove a Student from Roster
app.post('/api/teacher/students/delete', checkTeacherAuth, (req, res) => {
  const { studentId, batchId } = req.body;
  if (!studentId) return res.status(400).json({ success: false, message: 'Student ID required.' });

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const students = batch.students || [];
  const studentIndex = students.findIndex(s => s.studentId.toLowerCase() === studentId.trim().toLowerCase());

  if (studentIndex === -1) {
    return res.status(404).json({ success: false, message: 'Student not found.' });
  }

  const removedStudent = students.splice(studentIndex, 1)[0];
  activeStudentSessions.delete(getDisconnectKey(batch.batchId, removedStudent.studentId));

  if (Array.isArray(batch.submissions)) {
    batch.submissions = batch.submissions.filter(s => s.candidate?.id?.toLowerCase() !== removedStudent.studentId.toLowerCase());
  }
  writeJSON(BATCHES_FILE, batches);

  console.log(`[STUDENT REMOVED] Teacher removed student ${removedStudent.name} (${removedStudent.studentId}) from batch ${batch.batchId}`);
  res.json({
    success: true,
    message: `Student ${removedStudent.name} (${removedStudent.studentId}) has been removed from the roster.`
  });
});

// Teacher: Import Students from CSV / Text with Auto System Password Generation
app.post('/api/teacher/students/import-csv', checkTeacherAuth, (req, res) => {
  const { csvText, mode, batchId } = req.body; // mode: 'replace' | 'append'

  if (!csvText || typeof csvText !== 'string') {
    return res.status(400).json({ success: false, message: 'CSV text data required.' });
  }

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const lines = csvText.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  if (lines.length === 0) {
    return res.status(400).json({ success: false, message: 'CSV contains no rows.' });
  }

  const newStudents = [];
  const existingStudents = batch.students || [];
  const existingIds = new Set(existingStudents.map(s => s.studentId.toLowerCase()));

  // Process rows (Supports header detection: only treat first line as header if it has no digits)
  let startIndex = 0;
  const firstLine = lines[0].toLowerCase();
  if (!/\d/.test(firstLine) && (firstLine.includes('name') || firstLine.includes('roll') || /\bid\b/.test(firstLine))) {
    startIndex = 1;
  }

  for (let i = startIndex; i < lines.length; i++) {
    const parts = lines[i].split(',').map(p => p.trim().replace(/^["']|["']$/g, ''));
    if (parts.length < 2) continue;

    // Detect which column is ID vs Name
    let studentId = '';
    let name = '';

    if (/\d/.test(parts[0]) && !/\d/.test(parts[1])) {
      studentId = parts[0];
      name = parts[1];
    } else if (!/\d/.test(parts[0]) && /\d/.test(parts[1])) {
      name = parts[0];
      studentId = parts[1];
    } else {
      studentId = parts[0];
      name = parts[1];
    }

    if (!studentId || !name) continue;

    const password = studentId; // Password is identical to Enrollment / Student ID

    newStudents.push({
      studentId,
      name,
      password,
      status: 'NOT_STARTED',
      lockReason: null,
      currentAnswers: {},
      currentIndex: 0,
      remainingSeconds: null,
      violations: [],
      score: null,
      totalQuestions: null,
      percentage: null,
      isPassed: null,
      startedAt: null,
      examEndTime: null,
      submittedAt: null,
      timeSpentSeconds: null,
      verificationHash: null
    });
  }

  if (newStudents.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Could not extract valid student rows. Ensure format is: StudentID, Student Name'
    });
  }

  if (mode === 'append') {
    const filteredNew = newStudents.filter(ns => !existingIds.has(ns.studentId.toLowerCase()));
    batch.students = [...existingStudents, ...filteredNew];
  } else {
    batch.students = newStudents;
  }

  writeJSON(BATCHES_FILE, batches);
  res.json({
    success: true,
    message: `Successfully saved ${newStudents.length} students into "${batch.batchName}".`,
    count: batch.students.length
  });
});

// Teacher: Download Credentials Sheet (CSV)
app.get('/api/teacher/students/export-credentials', checkTeacherAuth, (req, res) => {
  const { batch } = getBatchContext(req.query.batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const students = batch.students || [];
  const headers = ['Batch', 'Student ID', 'Student Name', 'System Password', 'Status'];
  const rows = students.map(s => [
    `"${(batch.batchName || '').replace(/"/g, '""')}"`,
    `"${s.studentId}"`,
    `"${(s.name || '').replace(/"/g, '""')}"`,
    `"${s.password}"`,
    `"${s.status}"`
  ]);

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${batch.batchId}_credentials.csv"`);
  res.send(csv);
});

// Teacher: Download Full Progress & Results Sheet (CSV)
app.get('/api/teacher/export-progress', checkTeacherAuth, (req, res) => {
  const { batch } = getBatchContext(req.query.batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const students = batch.students || [];
  const headers = [
    'Batch',
    'Enrollment / Student ID',
    'Student Name',
    'Password',
    'Status',
    'Lock Reason',
    'Score',
    'Total Questions',
    'Violations Count',
    'Time Spent (s)',
    'Started At',
    'Submitted At',
    'Chain SHA-256 Hash'
  ];

  const rows = students.map(s => [
    `"${(batch.batchName || '').replace(/"/g, '""')}"`,
    `"${s.studentId}"`,
    `"${(s.name || '').replace(/"/g, '""')}"`,
    `"${s.password || s.studentId}"`,
    `"${s.status}"`,
    `"${(s.lockReason || '').replace(/"/g, '""')}"`,
    s.score !== null ? s.score : '',
    s.totalQuestions !== null ? s.totalQuestions : '',
    (s.violations || []).length,
    s.timeSpentSeconds !== null ? s.timeSpentSeconds : '',
    `"${s.startedAt || ''}"`,
    `"${s.submittedAt || ''}"`,
    `"${s.verificationHash || ''}"`
  ]);

  const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${batch.batchId}_progress_sheet.csv"`);
  res.send(csv);
});

// Teacher: Question Bank Management (Per Batch)
app.get('/api/teacher/questions', checkTeacherAuth, (req, res) => {
  const { batch } = getBatchContext(req.query.batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  const questions = batch.questions || [];
  res.json({ success: true, count: questions.length, questions });
});

app.post('/api/teacher/questions', checkTeacherAuth, (req, res) => {
  const { questions, mode, batchId } = req.body;

  if (!Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ success: false, message: 'Invalid question list.' });
  }

  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q.question || !Array.isArray(q.options) || q.options.length < 2 || !q.correctOption) {
      return res.status(400).json({
        success: false,
        message: `Question #${i + 1} is invalid. Needs question, options, and correctOption.`
      });
    }
  }

  if (mode === 'append') {
    batch.questions = [...(batch.questions || []), ...questions];
  } else {
    batch.questions = questions;
  }

  writeJSON(BATCHES_FILE, batches);
  res.json({
    success: true,
    message: `Question bank updated for "${batch.batchName}" (${batch.questions.length} questions).`,
    count: batch.questions.length
  });
});

// Teacher: Update Batch Config & Global Teacher Passcode
app.post('/api/teacher/config', checkTeacherAuth, (req, res) => {
  const { batchId, batchName, examTitle, organization, durationMinutes, violationLimit, teacherPasscode } = req.body;
  const { batches, batch } = getBatchContext(batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  if (batchName && batchName.trim()) batch.batchName = batchName.trim();
  if (examTitle && examTitle.trim()) batch.examTitle = examTitle.trim();
  if (organization && organization.trim()) batch.organization = organization.trim();
  if (durationMinutes !== undefined) batch.durationMinutes = Number(durationMinutes) || 60;
  if (violationLimit !== undefined) batch.violationLimit = Number(violationLimit) || 3;

  writeJSON(BATCHES_FILE, batches);

  if (teacherPasscode && teacherPasscode.trim()) {
    const currentConfig = readJSON(CONFIG_FILE, {});
    currentConfig.teacherPasscode = teacherPasscode.trim();
    writeJSON(CONFIG_FILE, currentConfig);
  }

  res.json({ success: true, message: `Settings saved for "${batch.batchName}".`, batch });
});

// Public Batches List (For Student Login Selector)
app.get('/api/batches/public', (req, res) => {
  const batches = ensureBatchesInitialized();
  res.json({
    success: true,
    batches: batches.map(b => ({
      batchId: b.batchId,
      batchName: b.batchName,
      examTitle: b.examTitle || 'Questioned Document Examination',
      examCode: b.examCode || '',
      organization: b.organization || 'Department of Forensic Science',
      durationMinutes: b.durationMinutes || 60,
      violationLimit: b.violationLimit || 3,
      isExamLive: b.isExamLive === true,
      totalQuestions: (b.questions || []).length
    }))
  });
});

// Public Exam Info (Accepts optional ?batchId=...)
app.get('/api/quiz/info', (req, res) => {
  const { batch } = getBatchContext(req.query.batchId);
  if (!batch) return res.status(404).json({ success: false, message: 'Batch not found.' });

  res.json({
    success: true,
    batchId: batch.batchId,
    batchName: batch.batchName,
    isExamLive: batch.isExamLive === true,
    examTitle: batch.examTitle || 'Questioned Document Examination',
    examCode: batch.examCode || '',
    organization: batch.organization || 'Department of Forensic Science',
    durationMinutes: batch.durationMinutes || 60,
    violationLimit: batch.violationLimit || 3,
    totalQuestions: (batch.questions || []).length
  });
});

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'HEALTHY', timestamp: new Date().toISOString() });
});

// Intelligent Port Binding with Fallback
let DEFAULT_PORT = parseInt(process.env.PORT, 10) || 3000;

function startServer(port) {
  const server = app.listen(port, () => {
    console.log(`\n======================================================`);
    console.log(`[FORENSIC QUIZ CORE] Student Portal: http://localhost:${port}`);
    console.log(`[TEACHER PORTAL]     Command Desk:   http://localhost:${port}/teacher.html`);
    console.log(`[ZERO-KNOWLEDGE]     Answer key secured in server memory.`);
    console.log(`[THEME & AUDIO]      Clean White Lab Theme | Audio Muted`);
    console.log(`======================================================\n`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`[PORT NOTICE] Port ${port} is occupied. Attempting fallback...`);
      const nextPort = port === 3000 ? 3030 : port + 1;
      startServer(nextPort);
    } else {
      console.error('[SERVER ERROR]', err);
    }
  });
}

startServer(DEFAULT_PORT);

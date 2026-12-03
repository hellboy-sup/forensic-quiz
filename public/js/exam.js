/**
 * EXAM CONTROLLER - PROGRESS RESTORATION & RESUME ENGINE
 * Completely silent. Handles answers, timer, auto-sync, and lock states.
 */

document.addEventListener('DOMContentLoaded', async () => {
  let rawSession = sessionStorage.getItem('forensic_active_session');
  if (!rawSession) {
    rawSession = localStorage.getItem('forensic_active_session_backup');
  }
  if (!rawSession) {
    alert('No active session found. Redirecting to student login.');
    window.location.href = '/index.html';
    return;
  }

  const session = JSON.parse(rawSession);
  const questions = session.questions || [];
  const student = session.student;
  const sessionId = session.sessionId;
  const batchId = session.batchId || 'default';

  // DOM Elements
  const examTitleEl = document.getElementById('examTitle');
  const candidateNameEl = document.getElementById('candidateName');
  const candidateIdEl = document.getElementById('candidateId');
  const timerDisplayEl = document.getElementById('timerDigits');
  const violationBadgeEl = document.getElementById('violationBadge');

  // Dedicated Synchronous Chronometer Display Renderer
  function renderTimerDisplay(seconds) {
    if (!timerDisplayEl) return;
    const clamped = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    timerDisplayEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    if (clamped <= 120) {
      timerDisplayEl.className = 'timer-digits danger';
    } else if (clamped <= 300) {
      timerDisplayEl.className = 'timer-digits warning';
    } else {
      timerDisplayEl.className = 'timer-digits';
    }
  }

  // Restore State from Session / Server with Fixed Milestone End Time
  let currentIndex = session.currentIndex || 0;
  const durationTotalSeconds = (Number(session.durationMinutes) || 60) * 60;

  // Derive fixed absolute end timestamp
  let examEndTimeMs = session.examEndTimeMs || (session.examEndTime ? new Date(session.examEndTime).getTime() : null);
  if (!examEndTimeMs && session.startedAt) {
    examEndTimeMs = new Date(session.startedAt).getTime() + (durationTotalSeconds * 1000);
  }
  if (!examEndTimeMs) {
    examEndTimeMs = Date.now() + (durationTotalSeconds * 1000);
  }
  session.examEndTimeMs = examEndTimeMs;

  // Calculate remaining seconds directly against fixed end-time milestone
  let remainingSeconds = Math.max(0, Math.floor((examEndTimeMs - Date.now()) / 1000));
  if (typeof session.remainingSeconds === 'number' && session.remainingSeconds < remainingSeconds) {
    remainingSeconds = session.remainingSeconds;
  }
  session.remainingSeconds = remainingSeconds;

  // Render timer digits IMMEDIATELY synchronously (prevents any flicker or reset to 60:00)
  renderTimerDisplay(remainingSeconds);

  const userAnswers = new Map(Object.entries(session.currentAnswers || {}));
  const flaggedQuestions = new Set(session.flaggedQuestions || []);
  let isSubmitting = false;

  // Track the furthest question reached / unlocked
  let maxReachedIndex = typeof session.maxReachedIndex === 'number' ? session.maxReachedIndex : currentIndex;
  questions.forEach((q, i) => {
    if (userAnswers.has(q.id)) {
      maxReachedIndex = Math.max(maxReachedIndex, i);
    }
  });
  maxReachedIndex = Math.max(maxReachedIndex, currentIndex);
  session.maxReachedIndex = maxReachedIndex;
  sessionStorage.setItem('forensic_active_session', JSON.stringify(session));
  localStorage.setItem('forensic_active_session_backup', JSON.stringify(session));

  const questionNumEl = document.getElementById('questionNum');
  const totalQuestionsEl = document.getElementById('totalQuestions');
  const artifactCategoryEl = document.getElementById('artifactCategory');
  const artifactIdEl = document.getElementById('artifactId');
  const questionPromptEl = document.getElementById('questionPrompt');
  const optionsContainerEl = document.getElementById('optionsContainer');

  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const flagBtn = document.getElementById('flagBtn');
  const submitExamBtn = document.getElementById('submitExamBtn');
  const matrixGridEl = document.getElementById('matrixGrid');

  const submitModal = document.getElementById('submitConfirmModal');
  const confirmSubmitBtn = document.getElementById('confirmSubmitBtn');
  const cancelSubmitBtn = document.getElementById('cancelSubmitBtn');
  const answeredCountEl = document.getElementById('modalAnsweredCount');
  const remainingCountEl = document.getElementById('modalRemainingCount');

  const lockOverlay = document.getElementById('lockOverlay');
  const lockReasonText = document.getElementById('lockReasonText');

  function showLockScreen(reason) {
    if (typeof timerInterval !== 'undefined') clearInterval(timerInterval);
    if (typeof syncInterval !== 'undefined') clearInterval(syncInterval);
    if (shield) shield.stop();
    if (lockOverlay) {
      if (lockReasonText) lockReasonText.textContent = reason || 'Session locked by supervisor.';
      lockOverlay.style.display = 'flex';
    }
  }

  // Confirm reload immediately so server cancels any disconnect timer if student simply refreshed
  try {
    fetch('/api/student/confirm-reload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId: student.studentId, batchId })
    });
  } catch (e) {}

  // Real-Time Server Session Check on Page Load
  try {
    const statusRes = await fetch(`/api/student/status?studentId=${encodeURIComponent(student.studentId)}&batchId=${encodeURIComponent(batchId)}`);
    const statusData = await statusRes.json();
    if (statusData.success) {
      if (statusData.locked || statusData.status === 'LOCKED') {
        showLockScreen(statusData.lockReason || 'Browser window or tab was closed. Please inform your instructor to unlock your exam.');
        return; // HALT: Student cannot proceed with exam while locked
      }
      if (statusData.status === 'SUBMITTED') {
        alert('This assessment has already been completed and submitted.');
        window.location.href = `/b/${encodeURIComponent(batchId)}`;
        return;
      }
      if (typeof statusData.remainingSeconds === 'number') {
        remainingSeconds = Math.min(remainingSeconds, statusData.remainingSeconds);
        session.remainingSeconds = remainingSeconds;
        if (statusData.examEndTime) {
          session.examEndTime = statusData.examEndTime;
          session.examEndTimeMs = new Date(statusData.examEndTime).getTime();
        }
        renderTimerDisplay(remainingSeconds);
        sessionStorage.setItem('forensic_active_session', JSON.stringify(session));
        localStorage.setItem('forensic_active_session_backup', JSON.stringify(session));
      }
      if (Array.isArray(statusData.violations)) {
        if (violationBadgeEl) {
          violationBadgeEl.textContent = `VIOLATIONS: ${statusData.violations.length}/${session.violationLimit || 3}`;
          violationBadgeEl.className = statusData.violations.length > 0 ? 'badge badge-red' : 'badge badge-green';
        }
      }
      if (Array.isArray(statusData.flaggedQuestions)) {
        statusData.flaggedQuestions.forEach(id => flaggedQuestions.add(id));
        session.flaggedQuestions = Array.from(flaggedQuestions);
        sessionStorage.setItem('forensic_active_session', JSON.stringify(session));
        localStorage.setItem('forensic_active_session_backup', JSON.stringify(session));
      }
    }
  } catch (err) {
    console.warn('Initial session check warning:', err);
  }

  const securityWarningModal = document.getElementById('securityWarningModal');
  const warningIcon = document.getElementById('warningIcon');
  const warningTitleText = document.getElementById('warningTitleText');
  const warningCountBadge = document.getElementById('warningCountBadge');
  const warningDetailsText = document.getElementById('warningDetailsText');
  const warningRemainingText = document.getElementById('warningRemainingText');
  const ackWarningBtn = document.getElementById('ackWarningBtn');

  if (ackWarningBtn && securityWarningModal) {
    ackWarningBtn.addEventListener('click', () => {
      securityWarningModal.classList.remove('active');
    });
  }

  // Populate Header
  if (examTitleEl) examTitleEl.textContent = session.examTitle || 'Forensic Assessment';
  if (candidateNameEl) candidateNameEl.textContent = student.name;
  if (candidateIdEl) candidateIdEl.textContent = student.studentId;
  if (totalQuestionsEl) totalQuestionsEl.textContent = questions.length;

  // Proctoring Shield
  const shield = new window.ProctoringShield({
    studentId: student.studentId,
    batchId,
    sessionId: sessionId,
    violationLimit: session.violationLimit || 3,
    getStateCallback: () => ({
      currentAnswers: Object.fromEntries(userAnswers),
      currentIndex,
      remainingSeconds,
      flaggedQuestions: Array.from(flaggedQuestions)
    }),
    onViolation: (v) => {
      if (violationBadgeEl) {
        violationBadgeEl.textContent = `VIOLATIONS: ${v.count}/${v.max}`;
        if (v.count > 0) violationBadgeEl.className = 'badge badge-red';
      }

      // Check violation type: Tab Switch vs DevTools
      const isTabSwitch = (v.type || '').includes('TAB') || (v.type || '').includes('BLUR');

      // If under limit, display the appropriate warning popup
      if (v.count < v.max && !v.locked) {
        if (securityWarningModal) {
          if (warningIcon) warningIcon.textContent = isTabSwitch ? '👁️' : '🚨';
          if (warningTitleText) {
            warningTitleText.textContent = isTabSwitch 
              ? 'TAB SWITCH DETECTED' 
              : 'DEVELOPER TOOLS / INSPECT DETECTED';
          }
          if (warningCountBadge) warningCountBadge.textContent = `WARNING ${v.count} OF ${v.max}`;
          if (warningDetailsText) {
            warningDetailsText.textContent = isTabSwitch
              ? 'Switching browser tabs or minimizing the window is prohibited during the examination.'
              : (v.details || 'Opening Developer Tools, Inspect Element, or page source is prohibited.');
          }
          if (warningRemainingText) {
            const remaining = v.max - v.count;
            warningRemainingText.textContent = isTabSwitch
              ? `⚠️ NOTICE: You have ${remaining} warning${remaining > 1 ? 's' : ''} remaining. On 3 tab switches, your exam will be LOCKED.`
              : `⚠️ NOTICE: You have ${remaining} warning${remaining > 1 ? 's' : ''} remaining. On 3 warnings, your exam will be LOCKED.`;
          }
          securityWarningModal.classList.add('active');
        }
      } else {
        // Warning 3 or locked: Close warning modal and immediately display full lock screen
        if (securityWarningModal) securityWarningModal.classList.remove('active');
        const lockMsg = isTabSwitch 
          ? `Exceeded permitted security warnings (${v.count}/${v.max}): 3 Tab switches / window minimizes detected.`
          : (v.lockReason || `Exceeded permitted security warnings (${v.count}/${v.max}): Developer Tools access detected.`);
        showLockScreen(lockMsg);
      }
    },
    onLocked: (reason) => {
      if (securityWarningModal) securityWarningModal.classList.remove('active');
      showLockScreen(reason);
    }
  });

  shield.setSession(student.studentId, sessionId, session.violationLimit || 3, batchId);

  // Periodic Server Progress Sync
  async function syncProgress() {
    if (isSubmitting) return;
    try {
      const res = await fetch('/api/student/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: student.studentId,
          batchId,
          currentAnswers: Object.fromEntries(userAnswers),
          flaggedQuestions: Array.from(flaggedQuestions),
          currentIndex,
          remainingSeconds
        })
      });

      const syncData = await res.json();
      if (syncData.locked) {
        showLockScreen(syncData.lockReason || 'Page refreshed or session locked by supervisor.');
        return;
      }

      // Update local session storage
      session.currentAnswers = Object.fromEntries(userAnswers);
      session.flaggedQuestions = Array.from(flaggedQuestions);
      session.currentIndex = currentIndex;
      session.maxReachedIndex = maxReachedIndex;
      session.remainingSeconds = remainingSeconds;
      sessionStorage.setItem('forensic_active_session', JSON.stringify(session));
    } catch (err) {
      console.warn('Sync failed:', err);
    }
  }

  // Sync every 4 seconds
  const syncInterval = setInterval(syncProgress, 4000);

  // Build Matrix Palette
  function buildMatrix() {
    matrixGridEl.innerHTML = '';
    questions.forEach((q, idx) => {
      const btn = document.createElement('button');
      btn.className = 'matrix-btn';
      btn.textContent = idx + 1;
      btn.dataset.index = idx;
      btn.addEventListener('click', () => {
        // Any question up to maxReachedIndex has already been reached/unlocked and can be visited freely!
        if (idx <= maxReachedIndex) {
          goToQuestion(idx);
          return;
        }

        // If attempting to jump ahead to an unreached question:
        const isMaxAnswered = userAnswers.has(questions[maxReachedIndex]?.id);
        if (idx === maxReachedIndex + 1 && isMaxAnswered) {
          maxReachedIndex = idx;
          session.maxReachedIndex = maxReachedIndex;
          goToQuestion(idx);
          return;
        }

        if (!isMaxAnswered) {
          alert(`You must select an answer for Question ${maxReachedIndex + 1} before proceeding to new questions.`);
        } else {
          alert('Questions must be unlocked sequentially. Please proceed to the next question.');
        }
      });
      matrixGridEl.appendChild(btn);
    });
    updateMatrixState();
  }

  function updateMatrixState() {
    const buttons = matrixGridEl.querySelectorAll('.matrix-btn');
    const isCurrentAnswered = userAnswers.has(questions[currentIndex]?.id);

    buttons.forEach((btn, idx) => {
      const q = questions[idx];
      btn.classList.toggle('active', idx === currentIndex);
      btn.classList.toggle('answered', userAnswers.has(q.id));
      btn.classList.toggle('flagged', flaggedQuestions.has(q.id));

      // A question is locked ONLY if it is beyond the furthest unlocked question
      const isNextImmediateUnlocked = (idx === maxReachedIndex + 1 && isCurrentAnswered && currentIndex === maxReachedIndex);
      const isLockedFuture = idx > maxReachedIndex && !isNextImmediateUnlocked;
      btn.classList.toggle('locked-future', isLockedFuture);
    });
  }

  // Render Current Question
  function renderCurrentQuestion() {
    const q = questions[currentIndex];
    if (!q) return;

    if (questionNumEl) questionNumEl.textContent = currentIndex + 1;
    if (artifactCategoryEl) artifactCategoryEl.textContent = q.category || 'General Forensics';
    if (artifactIdEl) artifactIdEl.textContent = `ARTIFACT // ${q.id}`;
    if (questionPromptEl) questionPromptEl.textContent = q.question;

    optionsContainerEl.innerHTML = '';
    const selectedOption = userAnswers.get(q.id);
    const isCurrentAnswered = Boolean(selectedOption);

    q.options.forEach((opt, optIndex) => {
      const card = document.createElement('div');
      card.className = 'option-card';
      if (selectedOption === opt.id) {
        card.classList.add('selected');
      }

      const letterBadge = document.createElement('div');
      letterBadge.className = 'option-letter';
      letterBadge.textContent = opt.id || String.fromCharCode(65 + optIndex);

      const textSpan = document.createElement('div');
      textSpan.className = 'option-text';
      textSpan.textContent = opt.text;

      card.appendChild(letterBadge);
      card.appendChild(textSpan);

      card.addEventListener('click', () => {
        userAnswers.set(q.id, opt.id);
        if (currentIndex === maxReachedIndex && maxReachedIndex + 1 < questions.length) {
          maxReachedIndex = Math.max(maxReachedIndex, currentIndex + 1);
          session.maxReachedIndex = maxReachedIndex;
        }
        renderCurrentQuestion();
        updateMatrixState();
        syncProgress();
      });

      optionsContainerEl.appendChild(card);
    });

    // Update Nav Buttons
    if (prevBtn) prevBtn.disabled = currentIndex === 0;

    const isLastQuestion = currentIndex === questions.length - 1;

    // Requirement 2 & 3:
    // - Without answering, student cannot go to another question
    // - Submit button appears ONLY at the last question
    if (isLastQuestion) {
      if (nextBtn) nextBtn.style.display = 'none';
      if (submitExamBtn) {
        submitExamBtn.style.display = 'inline-flex';
        submitExamBtn.disabled = !isCurrentAnswered;
        submitExamBtn.style.opacity = isCurrentAnswered ? '1' : '0.5';
        submitExamBtn.style.cursor = isCurrentAnswered ? 'pointer' : 'not-allowed';
        submitExamBtn.title = isCurrentAnswered ? 'Submit your completed assessment' : 'Select an answer to enable final submission';
      }
    } else {
      if (submitExamBtn) submitExamBtn.style.display = 'none'; // HIDDEN on all earlier questions
      if (nextBtn) {
        nextBtn.style.display = 'inline-flex';
        nextBtn.textContent = 'Next Question ➔';
        nextBtn.disabled = !isCurrentAnswered;
        nextBtn.style.opacity = isCurrentAnswered ? '1' : '0.5';
        nextBtn.style.cursor = isCurrentAnswered ? 'pointer' : 'not-allowed';
        nextBtn.title = isCurrentAnswered ? 'Proceed to next question' : 'You must select an answer before continuing to the next question';
      }
    }

    if (flagBtn) {
      const isFlagged = flaggedQuestions.has(q.id);
      flagBtn.classList.toggle('btn-primary', isFlagged);
      flagBtn.textContent = isFlagged ? '★ Flagged' : '☆ Mark for Review';
    }

    updateMatrixState();
  }

  function goToQuestion(idx) {
    if (idx >= 0 && idx < questions.length) {
      if (idx > maxReachedIndex) {
        maxReachedIndex = idx;
        session.maxReachedIndex = maxReachedIndex;
      }
      currentIndex = idx;
      renderCurrentQuestion();
      syncProgress();
    }
  }

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (currentIndex > 0) goToQuestion(currentIndex - 1);
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      const q = questions[currentIndex];
      if (!userAnswers.has(q.id)) {
        alert('You must select an answer for this question before proceeding to the next question.');
        return;
      }
      if (currentIndex < questions.length - 1) {
        const nextIdx = currentIndex + 1;
        if (nextIdx > maxReachedIndex) {
          maxReachedIndex = nextIdx;
          session.maxReachedIndex = maxReachedIndex;
        }
        goToQuestion(nextIdx);
      }
    });
  }

  if (flagBtn) {
    flagBtn.addEventListener('click', () => {
      const q = questions[currentIndex];
      if (flaggedQuestions.has(q.id)) {
        flaggedQuestions.delete(q.id);
      } else {
        flaggedQuestions.add(q.id);
      }
      session.flaggedQuestions = Array.from(flaggedQuestions);
      sessionStorage.setItem('forensic_active_session', JSON.stringify(session));
      renderCurrentQuestion();
      updateMatrixState();
      syncProgress();
    });
  }

  // Submit Modal Logic
  if (submitExamBtn) {
    submitExamBtn.addEventListener('click', () => openSubmitModal());
  }

  function openSubmitModal() {
    const answeredCount = userAnswers.size;
    const remainingCount = questions.length - answeredCount;

    if (answeredCountEl) answeredCountEl.textContent = answeredCount;
    if (remainingCountEl) remainingCountEl.textContent = remainingCount;
    if (submitModal) submitModal.classList.add('active');
  }

  if (cancelSubmitBtn) {
    cancelSubmitBtn.addEventListener('click', () => {
      if (submitModal) submitModal.classList.remove('active');
    });
  }

  if (confirmSubmitBtn) {
    confirmSubmitBtn.addEventListener('click', () => {
      if (submitModal) submitModal.classList.remove('active');
      submitExam();
    });
  }

  // Timer Countdown
  const timerInterval = setInterval(() => {
    if (session.examEndTimeMs) {
      const msLeft = session.examEndTimeMs - Date.now();
      remainingSeconds = Math.max(0, Math.floor(msLeft / 1000));
    } else {
      remainingSeconds = Math.max(0, remainingSeconds - 1);
    }
    session.remainingSeconds = remainingSeconds;
    sessionStorage.setItem('forensic_active_session', JSON.stringify(session));
    localStorage.setItem('forensic_active_session_backup', JSON.stringify(session));

    renderTimerDisplay(remainingSeconds);

    if (remainingSeconds <= 0) {
      clearInterval(timerInterval);
      clearInterval(syncInterval);
      if (!isSubmitting) {
        alert('Time expired. Automatically submitting assessment.');
        submitExam();
      }
    }
  }, 1000);

  // Submit Final Answers to Server
  async function submitExam() {
    if (isSubmitting) return;
    isSubmitting = true;
    shield.stop();
    clearInterval(timerInterval);
    clearInterval(syncInterval);

    try {
      const res = await fetch('/api/student/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: student.studentId,
          batchId,
          answers: Object.fromEntries(userAnswers)
        })
      });

      const result = await res.json();
      if (result.success) {
        sessionStorage.removeItem('forensic_active_session');
        localStorage.removeItem('forensic_active_session_backup');
        sessionStorage.setItem('forensic_last_result', JSON.stringify(result.data));
        window.location.href = '/result.html';
      } else {
        isSubmitting = false;
        if (result.status === 'LOCKED') {
          showLockScreen(result.message || 'Session locked.');
          return;
        }
        alert(`Error: ${result.message}`);
      }
    } catch (err) {
      console.error('Submission failed:', err);
      alert('Network error submitting assessment.');
      isSubmitting = false;
    }
  }

  // Initialize
  buildMatrix();
  renderCurrentQuestion();
});

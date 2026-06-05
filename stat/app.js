/* ════════════════════════════════════════════════
   ЦИФРОВОЙ ЭКСПЕРТ НПБ — JavaScript
   RAG-проверка по БД + анализ DeepSeek на странице
════════════════════════════════════════════════ */

// ─── THEME ───────────────────────────────────────
const themeBtn = document.getElementById('themeBtn');
const themeIcon = document.getElementById('themeIcon');

function setTheme(dark) {
  document.body.classList.toggle('dark', dark);
  themeIcon.className = dark ? 'fas fa-sun' : 'fas fa-moon';
  localStorage.setItem('medTheme', dark ? 'dark' : 'light');
}

setTheme(localStorage.getItem('medTheme') === 'dark');
themeBtn.addEventListener('click', () =>
  setTheme(!document.body.classList.contains('dark'))
);

// ─── PAGE ROUTING ─────────────────────────────────
const homePage = document.getElementById('homePage');
const toolPage = document.getElementById('toolPage');

function showTool() {
  homePage.classList.remove('active');
  toolPage.classList.add('active');
  window.scrollTo(0, 0);
}
function showHome() {
  toolPage.classList.remove('active');
  homePage.classList.add('active');
  window.scrollTo(0, 0);
}

['goToolHero', 'goToolNav', 'goToolHow'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', showTool);
});
document.getElementById('backBtn').addEventListener('click', showHome);

// ─── ELEMENTS ─────────────────────────────────────
const appealInput   = document.getElementById('appealInput');
const answerInput   = document.getElementById('answerInput');
const checkBtn      = document.getElementById('checkBtn');
const clearBtn      = document.getElementById('clearBtn');
const resultsSection= document.getElementById('resultsSection');
const stepRag       = document.getElementById('stepRag');
const stepAi        = document.getElementById('stepAi');
const stepResult    = document.getElementById('stepResult');
const ragContainer  = document.getElementById('ragContainer');
const ragMeta       = document.getElementById('ragMeta');
const aiStatus      = document.getElementById('aiStatus');
const reasoningBlock= document.getElementById('reasoningBlock');
const reasoningHead = document.getElementById('reasoningHead');
const reasoningBody = document.getElementById('reasoningBody');
const scoreBadge    = document.getElementById('scoreBadge');
const scoreFill     = document.getElementById('scoreFill');
const verdictText   = document.getElementById('verdictText');
const errorsContainer = document.getElementById('errorsContainer');
const coverageCard    = document.getElementById('coverageCard');
const coverageContainer = document.getElementById('coverageContainer');
const originalDisplay = document.getElementById('originalDisplay');
const diffDisplay   = document.getElementById('diffDisplay');
const resultDisplay = document.getElementById('resultDisplay');
const reviewControls= document.getElementById('reviewControls');
const reviewCount   = document.getElementById('reviewCount');
const acceptAllBtn  = document.getElementById('acceptAllBtn');
const rejectAllBtn  = document.getElementById('rejectAllBtn');
const toastEl       = document.getElementById('toast');

// При открытии через file:// обращаемся к серверу напрямую
const API_BASE = location.protocol === 'file:' ? 'http://localhost:3000' : '';

// ─── EXAMPLES ────────────────────────────────────
// Каждый пример — пара «обращение гражданина + проект ответа»,
// чтобы ИИ мог проверить полноту ответа по контексту обращения.
const EXAMPLES = {
  bad: {
    appeal:
      'Прошу разъяснить, имею ли я право на бесплатное лечение гипертонической болезни и в какой срок будет рассмотрено моё обращение.',
    answer:
      'Уважаемый Иван Иванович, ваше обращение рассмотрено. По ФЗ-144 вы имеете право на получение медицинской помощи и лечение гипертонии. Ваш диагноз: гипертоническая болезнь I20.',
  },
  good: {
    appeal:
      'Прошу разъяснить порядок получения медицинской помощи при гипертонической болезни и подтвердить, что мои персональные данные при этом защищены.',
    answer:
      'Уважаемый Иван Иванович, в соответствии со ст. 19 Федерального закона от 21.11.2011 № 323-ФЗ «Об основах охраны здоровья граждан в РФ» и Порядком оказания медицинской помощи при гипертонической болезни (Приказ Минздрава №917н), при вашем диагнозе (гипертоническая болезнь, код I10) необходимо немедикаментозное лечение и коррекция образа жизни. Согласие на обработку персональных данных получено (ст. 6 Федерального закона № 152-ФЗ от 27.07.2006).',
  },
  icd: {
    appeal:
      'Прошу сообщить, какой диагноз и код по МКБ-10 установлены мне по результатам обследования.',
    answer:
      'Уважаемый пациент, по результатам обследования вам выставлен диагноз гипертоническая болезнь с кодом I11.9 согласно МКБ-10.',
  },
};

document.querySelectorAll('.example').forEach(el => {
  el.addEventListener('click', () => {
    const ex = EXAMPLES[el.dataset.ex];
    if (!ex) return;
    appealInput.value = ex.appeal || '';
    answerInput.value = ex.answer || '';
    answerInput.focus();
  });
});

// ─── TOAST ────────────────────────────────────────
let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
}

// ─── HTML / DIFF ──────────────────────────────────
function escHtml(s) {
  return String(s || '').replace(/[&<>]/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]
  ));
}

// Разбивает текст на сегменты: «контекст» (без изменений) и «правки».
// Подряд идущие удаления/вставки объединяются в одну правку, чтобы
// замену «было → стало» можно было принять или отклонить целиком.
// Возвращает null, если diff-движок недоступен.
function buildSegments(orig, fixed) {
  if (typeof diff_match_patch === 'undefined') return null;
  const dmp = new diff_match_patch();
  const diffs = dmp.diff_main(orig, fixed);
  dmp.diff_cleanupSemantic(diffs);

  const segments = [];
  let id = 0;
  for (let i = 0; i < diffs.length; i++) {
    if (diffs[i][0] === 0) {
      segments.push({ type: 'ctx', text: diffs[i][1] });
      continue;
    }
    let del = '', ins = '';
    while (i < diffs.length && diffs[i][0] !== 0) {
      if (diffs[i][0] === 1) ins += diffs[i][1];
      else del += diffs[i][1];
      i++;
    }
    i--;
    segments.push({ type: 'chg', id: id++, del, ins, accepted: true });
  }
  return segments;
}

// ─── NDJSON STREAM READER ─────────────────────────
async function readNdjson(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();

    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      let evt;
      try { evt = JSON.parse(s); } catch { continue; }
      onEvent(evt);
    }
  }
  if (buffer.trim()) {
    try { onEvent(JSON.parse(buffer.trim())); } catch { /* ignore */ }
  }
}

// ─── ЛОКАЛЬНЫЕ ПРОВЕРКИ (fallback без сервера) ────
function runLocalChecks(text) {
  const errors = [];

  if (/\bФЗ[-\s]?144\b/i.test(text) || /\bФЗ[-\s]?313\b/i.test(text)) {
    errors.push({
      title: 'Сомнительная ссылка на федеральный закон',
      problem: 'Указан закон, не относящийся к сфере охраны здоровья.',
      suggest: 'Замените на Федеральный закон № 323-ФЗ.',
      ref: 'Реестр профильных законов',
      severity: 'high',
    });
  }
  if (/персональн/i.test(text) && !/152[-\s]?фз|фз[-\s]?152/i.test(text)) {
    errors.push({
      title: 'Персональные данные без ссылки на ФЗ-152',
      problem: 'Упомянута обработка персональных данных без правового основания.',
      suggest: 'Добавьте ссылку на ст. 6 ФЗ № 152-ФЗ.',
      ref: '№ 152-ФЗ, ст. 6',
      severity: 'medium',
    });
  }
  if (/медицинск|пациент|лечени/i.test(text) && !/323[-\s]?фз|фз[-\s]?323/i.test(text)) {
    errors.push({
      title: 'Нет ссылки на ФЗ-323',
      problem: 'Ответ о медицинской помощи без ссылки на профильный закон.',
      suggest: 'Добавьте ссылку на ст. 19 ФЗ № 323-ФЗ.',
      ref: '№ 323-ФЗ, ст. 19',
      severity: 'medium',
    });
  }
  if (/гипертони/i.test(text) && /\bI20\b/i.test(text)) {
    errors.push({
      title: 'Неверный код МКБ-10',
      problem: 'Код I20 (стенокардия) не соответствует гипертонической болезни.',
      suggest: 'Используйте код I10.',
      ref: 'МКБ-10, код I10',
      severity: 'high',
    });
  }
  return errors;
}

function autoFix(text) {
  let fixed = text
    .replace(/\bФЗ[-\s]?144\b/gi, 'Федеральный закон № 323-ФЗ')
    .replace(/\bФЗ[-\s]?313\b/gi, 'Федеральный закон № 323-ФЗ');
  if (/гипертони/i.test(fixed) && /\bI20\b/i.test(fixed)) {
    fixed = fixed.replace(/\bI20\b/gi, 'I10');
  }
  return fixed;
}

// ─── PIPELINE ─────────────────────────────────────
function setStage(el, state) {
  el.dataset.state = state;
}

// ─── RAG RENDER ───────────────────────────────────
function renderRag(docs, kbSize) {
  ragMeta.textContent = kbSize
    ? `БД: ${kbSize} документов · найдено: ${docs.length}`
    : '';

  if (!docs.length) {
    ragContainer.innerHTML =
      '<p class="rag-empty">Релевантных документов в базе данных не найдено.</p>';
    return;
  }

  ragContainer.innerHTML = docs.map((d, i) => {
    const pct = Math.round((d.relevance || 0) * 100);
    return `
      <div class="rag-item">
        <div class="rag-item-head">
          <span class="rag-rank">#${i + 1}</span>
          <span class="rag-law">${escHtml(d.law)}</span>
          <span class="rag-source">${escHtml(d.source)}</span>
          <span class="rag-rel">
            <span class="rag-rel-bar"><span style="width:${pct}%"></span></span>
            ${pct}%
          </span>
        </div>
        <div class="rag-title">${escHtml(d.title)}</div>
        <div class="rag-text">${escHtml(d.text)}</div>
      </div>`;
  }).join('');
}

// ─── ОШИБКИ / ОЦЕНКА ──────────────────────────────
const SEV = {
  high:   { cls: 'sev-high',   label: 'Грубая ошибка', weight: 26 },
  medium: { cls: 'sev-medium', label: 'Замечание',     weight: 13 },
  low:    { cls: 'sev-low',    label: 'Стилистика',    weight: 6  },
};

function renderErrors(errors) {
  if (!errors.length) {
    errorsContainer.innerHTML = `
      <div class="success-msg">
        <i class="fas fa-check-circle"></i>
        Несоответствий с базой данных НПА не выявлено
      </div>`;
    return;
  }

  errorsContainer.innerHTML =
    '<div class="error-list">' +
    errors.map((e, i) => {
      const sev = SEV[e.severity] || SEV.medium;
      return `
        <div class="error-item ${sev.cls}">
          <div class="err-head">
            <span class="err-sev">${sev.label}</span>
            ${e.ref ? `<span class="err-ref"><i class="fas fa-database"></i> ${escHtml(e.ref)}</span>` : ''}
          </div>
          <div class="err-title">#${i + 1} · ${escHtml(e.title)}</div>
          ${e.problem ? `<div class="err-line"><b>Проблема:</b> ${escHtml(e.problem)}</div>` : ''}
          ${e.suggest ? `<div class="err-line"><b>Решение:</b> ${escHtml(e.suggest)}</div>` : ''}
        </div>`;
    }).join('') +
    '</div>';
}

function renderScore(errors) {
  const penalty = errors.reduce(
    (s, e) => s + (SEV[e.severity] || SEV.medium).weight, 0
  );
  const pct = errors.length === 0
    ? 100
    : Math.min(96, Math.max(5, 100 - penalty));

  scoreFill.style.width = pct + '%';

  if (pct === 100) {
    scoreBadge.textContent = '✅ Соответствует НПА';
    scoreBadge.className = 'score-badge ok';
  } else if (pct >= 60) {
    scoreBadge.textContent = `⚠️ ${errors.length} замечаний`;
    scoreBadge.className = 'score-badge warn';
  } else {
    scoreBadge.textContent = `❌ ${errors.length} ошибок`;
    scoreBadge.className = 'score-badge err';
  }
  return pct;
}

// ─── СООТВЕТСТВИЕ ОБРАЩЕНИЮ ───────────────────────
// Показывает, на какие вопросы из обращения гражданина
// проект ответа отвечает, а какие остались без ответа.
function renderCoverage(questions) {
  if (!questions.length) {
    coverageContainer.innerHTML =
      '<p class="rag-empty">Не удалось выделить вопросы из обращения.</p>';
    return;
  }

  const answered = questions.filter(q => q.answered).length;
  const allOk = answered === questions.length;

  coverageContainer.innerHTML =
    `<div class="coverage-summary">` +
    `${allOk ? '✅' : '⚠️'} Закрыто вопросов обращения: ${answered} из ${questions.length}` +
    `</div>` +
    '<div class="coverage-list">' +
    questions.map((q, i) => {
      const ok = !!q.answered;
      return `
        <div class="coverage-item ${ok ? 'cov-ok' : 'cov-miss'}">
          <span class="cov-ico"><i class="fas fa-${ok ? 'check' : 'xmark'}"></i></span>
          <div class="cov-body">
            <div class="cov-q">Вопрос ${i + 1}: ${escHtml(q.q)}</div>
            ${q.note ? `<div class="cov-note">${escHtml(q.note)}</div>` : ''}
          </div>
          <span class="cov-tag">${ok ? 'Закрыт' : 'Без ответа'}</span>
        </div>`;
    }).join('') +
    '</div>';
}

// ─── ПАРСИНГ JSON ОТ DEEPSEEK ─────────────────────
function parseResult(raw) {
  let s = String(raw || '').trim()
    .replace(/^```json/i, '')
    .replace(/^```/, '')
    .replace(/```$/, '')
    .trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  return JSON.parse(s);
}

// ─── ИНТЕРАКТИВНЫЕ ПРАВКИ ─────────────────────────
// Каждую правку DeepSeek можно принять (применить редакцию модели)
// или отклонить (оставить исходный текст). Итоговый текст
// пересобирается из выбранных правок в реальном времени.
let reviewSegments = null;

function chgTitle(seg) {
  return seg.accepted
    ? 'Правка применена — нажмите, чтобы отклонить'
    : 'Правка отклонена — нажмите, чтобы применить';
}

// Итоговый текст: контекст без изменений + принятые/отклонённые правки
function computeResult() {
  if (!reviewSegments) return lastFixed;
  return reviewSegments.map(seg =>
    seg.type === 'ctx' ? seg.text : (seg.accepted ? seg.ins : seg.del)
  ).join('');
}

// Пересборка панели «Итоговый текст» и счётчика применённых правок
function updateReviewResult() {
  const changes = reviewSegments
    ? reviewSegments.filter(s => s.type === 'chg')
    : [];

  if (reviewSegments && changes.length) {
    resultDisplay.innerHTML = '<div class="diff-final">' +
      reviewSegments.map(seg => {
        if (seg.type === 'ctx') return escHtml(seg.text);
        if (seg.accepted) {
          return seg.ins ? `<mark class="res-add">${escHtml(seg.ins)}</mark>` : '';
        }
        return escHtml(seg.del);
      }).join('') +
      '</div>';
  } else {
    resultDisplay.textContent = computeResult();
  }

  if (changes.length) {
    const applied = changes.filter(s => s.accepted).length;
    reviewCount.textContent =
      `Применено правок: ${applied} из ${changes.length}`;
  }
}

// Переключение одной правки по её id
function toggleChange(id) {
  const seg = reviewSegments &&
    reviewSegments.find(s => s.type === 'chg' && s.id === id);
  if (!seg) return;
  seg.accepted = !seg.accepted;

  const el = diffDisplay.querySelector(`.diff-change[data-id="${id}"]`);
  if (el) {
    el.classList.toggle('accepted', seg.accepted);
    el.classList.toggle('rejected', !seg.accepted);
    el.setAttribute('aria-pressed', String(seg.accepted));
    el.title = chgTitle(seg);
  }
  updateReviewResult();
}

// Принять / отклонить все правки сразу
function setAllChanges(accepted) {
  if (!reviewSegments) return;
  reviewSegments.forEach(s => { if (s.type === 'chg') s.accepted = accepted; });
  renderReviewDiff();
}

// Отрисовка интерактивного diff в колонке «Правки DeepSeek»
function renderReviewDiff() {
  if (!reviewSegments) {
    diffDisplay.innerHTML =
      `<div class="diff-final">${escHtml(lastFixed)}</div>`;
    reviewControls.classList.add('hidden');
    updateReviewResult();
    return;
  }

  const changes = reviewSegments.filter(s => s.type === 'chg');
  if (!changes.length) {
    diffDisplay.innerHTML =
      '<div class="diff-final diff-nochange">' +
      'Модель не предложила изменений — текст оставлен без правок.</div>';
    reviewControls.classList.add('hidden');
    updateReviewResult();
    return;
  }

  reviewControls.classList.remove('hidden');
  diffDisplay.innerHTML = '<div class="diff-final">' +
    reviewSegments.map(seg => {
      if (seg.type === 'ctx') return escHtml(seg.text);
      const cls = seg.accepted ? 'accepted' : 'rejected';
      const parts =
        (seg.del ? `<del>${escHtml(seg.del)}</del>` : '') +
        (seg.ins ? `<ins>${escHtml(seg.ins)}</ins>` : '');
      return `<span class="diff-change ${cls}" data-id="${seg.id}" ` +
        `role="button" tabindex="0" aria-pressed="${seg.accepted}" ` +
        `title="${chgTitle(seg)}">${parts}` +
        `<span class="chg-flag" aria-hidden="true"></span></span>`;
    }).join('') +
    '</div>';

  diffDisplay.querySelectorAll('.diff-change').forEach(el => {
    const id = +el.dataset.id;
    el.addEventListener('click', () => toggleChange(id));
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleChange(id);
      }
    });
  });

  updateReviewResult();
}

acceptAllBtn.addEventListener('click', () => setAllChanges(true));
rejectAllBtn.addEventListener('click', () => setAllChanges(false));

// ─── ОСНОВНАЯ ПРОВЕРКА ────────────────────────────
let lastOriginal = '';
let lastAppeal = '';
let lastFixed = '';

function resetResultsUI() {
  resultsSection.classList.remove('hidden');
  setStage(stepRag, 'active');
  setStage(stepAi, 'wait');
  setStage(stepResult, 'wait');

  ragContainer.innerHTML = '<p class="rag-empty">Поиск по базе данных НПА…</p>';
  ragMeta.textContent = '';

  aiStatus.innerHTML = '<span class="status-dot"></span> Ожидание RAG-выдачи…';
  reasoningBlock.classList.remove('visible', 'collapsed');
  reasoningBody.textContent = '';

  errorsContainer.innerHTML = '';
  coverageContainer.innerHTML = '';
  coverageCard.classList.add('hidden');
  reviewSegments = null;
  diffDisplay.innerHTML = '';
  resultDisplay.innerHTML = '';
  reviewControls.classList.add('hidden');
  reviewCount.textContent = '';
  originalDisplay.textContent = '';
  verdictText.textContent = '';
  scoreFill.style.width = '0%';
  scoreBadge.textContent = '';
  scoreBadge.className = 'score-badge';
}

function finishResult(text, errors, corrected, verdict, questions) {
  lastOriginal = text;
  lastAppeal = appealInput.value.trim();
  lastFixed = corrected && corrected.trim() ? corrected.trim() : text;

  const qs = Array.isArray(questions) ? questions : [];
  coverageCard.classList.toggle('hidden', qs.length === 0);
  if (qs.length) renderCoverage(qs);

  renderErrors(errors);
  const pct = renderScore(errors);

  verdictText.textContent =
    verdict ||
    (errors.length === 0
      ? 'Проект ответа соответствует нормативной базе.'
      : `Выявлено несоответствий с БД НПА: ${errors.length}.`);

  originalDisplay.textContent = text;
  reviewSegments = buildSegments(text, lastFixed);
  renderReviewDiff();

  setStage(stepAi, 'done');
  setStage(stepResult, 'done');
  aiStatus.innerHTML = '<i class="fas fa-circle-check"></i> Готово';
  if (reasoningBody.textContent.trim()) reasoningBlock.classList.add('collapsed');

  saveHistory(text, lastAppeal, pct, errors.length);
}

async function performCheck() {
  const text = answerInput.value.trim();
  const appeal = appealInput.value.trim();
  if (!text) { toast('Введите текст проекта ответа'); return; }

  resetResultsUI();
  resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

  checkBtn.disabled = true;
  checkBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> RAG-поиск…';

  let contentBuf = '';
  let gotRag = false;

  try {
    const response = await fetch(API_BASE + '/api/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, appeal }),
    });

    if (!response.ok || !response.body) throw new Error('bad response');

    await readNdjson(response, evt => {
      if (evt.t === 'rag') {
        gotRag = true;
        renderRag(evt.docs || [], evt.kbSize);
        setStage(stepRag, 'done');
        setStage(stepAi, 'active');
        aiStatus.innerHTML =
          '<span class="status-dot"></span> Сравнивает текст с базой знаний…';
        checkBtn.innerHTML = '<i class="fas fa-robot fa-spin"></i> Анализ DeepSeek…';
      } else if (evt.t === 'r') {
        reasoningBlock.classList.add('visible');
        reasoningBody.textContent += evt.d;
        reasoningBody.scrollTop = reasoningBody.scrollHeight;
      } else if (evt.t === 'c') {
        if (!contentBuf) {
          aiStatus.innerHTML =
            '<span class="status-dot"></span> Формирует исправленный вариант…';
        }
        contentBuf += evt.d;
      } else if (evt.t === 'error') {
        throw new Error(evt.d || 'server error');
      }
    });

    // Разбор финального ответа DeepSeek
    let parsed;
    try {
      parsed = parseResult(contentBuf);
    } catch {
      parsed = null;
    }

    if (parsed) {
      const errors = Array.isArray(parsed.errors) ? parsed.errors : [];
      const questions = Array.isArray(parsed.questions) ? parsed.questions : [];
      finishResult(text, errors, parsed.corrected, parsed.verdict, questions);
    } else {
      // DeepSeek ответил не JSON — показываем как есть + локальные проверки
      const errors = runLocalChecks(text);
      finishResult(text, errors, contentBuf || autoFix(text),
        'DeepSeek вернул ответ в свободной форме.');
    }
  } catch (err) {
    console.warn('Check error:', err.message);
    // Fallback: локальные проверки без сервера
    if (!gotRag) {
      renderRag([], 0);
      setStage(stepRag, 'done');
    }
    const errors = runLocalChecks(text);
    finishResult(text, errors, autoFix(text),
      '⚠️ Сервер недоступен — показаны локальные проверки. Запустите: npm start');
    toast('Сервер недоступен — выполнены локальные проверки');
  } finally {
    checkBtn.disabled = false;
    checkBtn.innerHTML = '<i class="fas fa-microscope"></i> Проверить';
  }
}

// ─── EVENTS: проверка ─────────────────────────────
checkBtn.addEventListener('click', performCheck);

clearBtn.addEventListener('click', () => {
  appealInput.value = '';
  answerInput.value = '';
  resultsSection.classList.add('hidden');
  appealInput.focus();
});

reasoningHead.addEventListener('click', () =>
  reasoningBlock.classList.toggle('collapsed')
);

document.getElementById('copyBtn').addEventListener('click', async () => {
  const out = computeResult();
  if (!out) return;
  try {
    await navigator.clipboard.writeText(out);
    toast('Итоговый текст скопирован');
  } catch {
    toast('Не удалось скопировать');
  }
});

document.getElementById('saveBtn').addEventListener('click', () => {
  const out = computeResult();
  const changes = reviewSegments
    ? reviewSegments.filter(s => s.type === 'chg')
    : [];
  const appliedLine = changes.length
    ? `Применено правок: ${changes.filter(s => s.accepted).length} из ${changes.length}\n\n`
    : '';
  const blob = new Blob(
    [`ОБРАЩЕНИЕ ГРАЖДАНИНА:\n\n${lastAppeal || '(не указано)'}\n\n\n` +
     `ИСХОДНЫЙ ПРОЕКТ ОТВЕТА:\n\n${lastOriginal}\n\n\n` +
     `ИТОГОВЫЙ ВАРИАНТ (применённые правки):\n\n${appliedLine}${out}`],
    { type: 'text/plain' }
  );
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'medical-review-log.txt';
  a.click();
  toast('Лог сохранён');
});

document.addEventListener('keydown', e => {
  if (e.target && e.target.id === 'consultInput') return;
  if (e.ctrlKey && e.key === 'Enter') performCheck();
});

// ─── ИСТОРИЯ ПРОВЕРОК ─────────────────────────────
const historyList = document.getElementById('historyList');
const histCount = document.getElementById('histCount');

function loadHistory() {
  try { return JSON.parse(localStorage.getItem('medHistory') || '[]'); }
  catch { return []; }
}

function saveHistory(text, appeal, score, errCount) {
  const hist = loadHistory();
  hist.unshift({
    id: Date.now(),
    text,
    appeal: appeal || '',
    score,
    errs: errCount,
    ts: new Date().toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    }),
  });
  localStorage.setItem('medHistory', JSON.stringify(hist.slice(0, 12)));
  renderHistory();
}

function renderHistory() {
  const hist = loadHistory();
  histCount.textContent = hist.length;

  if (!hist.length) {
    historyList.innerHTML = '<p class="empty-hist">История пуста</p>';
    return;
  }

  historyList.innerHTML = hist.map(h => {
    const cls = h.score >= 100 ? 'ok' : h.score >= 60 ? 'warn' : 'err';
    const preview = h.text.length > 46 ? h.text.slice(0, 46) + '…' : h.text;
    return `
      <div class="hist-entry" data-id="${h.id}">
        <div class="hist-main">
          <span class="hist-preview">${escHtml(preview)}</span>
          <span class="hist-time">${h.ts} · ${h.errs} замеч.</span>
        </div>
        <span class="hist-score ${cls}">${h.score}</span>
      </div>`;
  }).join('');

  historyList.querySelectorAll('.hist-entry').forEach(el => {
    el.addEventListener('click', () => {
      const item = loadHistory().find(h => String(h.id) === el.dataset.id);
      if (item) {
        appealInput.value = item.appeal || '';
        answerInput.value = item.text;
        answerInput.focus();
        appealInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  });
}

document.getElementById('clearHistBtn').addEventListener('click', () => {
  localStorage.removeItem('medHistory');
  renderHistory();
  toast('История очищена');
});

renderHistory();

/* ════════════════════════════════════════════════
   КОНСУЛЬТАНT DEEPSEEK (на странице, с RAG)
════════════════════════════════════════════════ */

const consultBody  = document.getElementById('consultBody');
const consultInput = document.getElementById('consultInput');
const consultSend  = document.getElementById('consultSend');

const consultHistory = [];
let consultBusy = false;

function consultScroll() {
  consultBody.scrollTop = consultBody.scrollHeight;
}

function addConsultMessage(role, text) {
  const msg = document.createElement('div');
  msg.className = 'chat-msg ' + role;

  const avatar = document.createElement('div');
  avatar.className = 'chat-msg-avatar';
  avatar.innerHTML = role === 'ai'
    ? '<i class="fas fa-robot"></i>'
    : '<i class="fas fa-user"></i>';

  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  bubble.textContent = text;

  msg.appendChild(avatar);
  msg.appendChild(bubble);
  consultBody.appendChild(msg);
  consultScroll();
  return bubble;
}

function autoGrowConsult() {
  consultInput.style.height = 'auto';
  consultInput.style.height = Math.min(consultInput.scrollHeight, 120) + 'px';
}

// Сообщение ИИ с потоковым рассуждением, ответом и RAG-источниками
function createAiStreamMessage() {
  const msg = document.createElement('div');
  msg.className = 'chat-msg ai';

  const avatar = document.createElement('div');
  avatar.className = 'chat-msg-avatar';
  avatar.innerHTML = '<i class="fas fa-robot"></i>';

  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';

  // RAG-источники
  const sources = document.createElement('div');
  sources.className = 'chat-sources';

  // Сворачиваемый блок рассуждения
  const think = document.createElement('div');
  think.className = 'chat-think';
  const thinkHead = document.createElement('button');
  thinkHead.type = 'button';
  thinkHead.className = 'chat-think-head';
  thinkHead.innerHTML =
    '<i class="fas fa-brain"></i>' +
    '<span class="chat-think-label">Рассуждение…</span>' +
    '<i class="fas fa-chevron-down chat-think-arrow"></i>';
  const thinkBody = document.createElement('div');
  thinkBody.className = 'chat-think-body';
  thinkHead.addEventListener('click', () => think.classList.toggle('collapsed'));
  think.appendChild(thinkHead);
  think.appendChild(thinkBody);

  const answer = document.createElement('div');
  answer.className = 'chat-answer';
  answer.innerHTML =
    '<span class="chat-typing"><span></span><span></span><span></span></span>';

  bubble.appendChild(sources);
  bubble.appendChild(think);
  bubble.appendChild(answer);
  msg.appendChild(avatar);
  msg.appendChild(bubble);
  consultBody.appendChild(msg);
  consultScroll();

  let hasReasoning = false;
  let hasContent = false;

  return {
    setSources(docs) {
      if (!docs || !docs.length) return;
      sources.classList.add('visible');
      sources.innerHTML =
        '<i class="fas fa-database"></i> RAG по БД: ' +
        docs.map(d => `<span class="src-chip">${d.source}</span>`).join('');
    },
    addReasoning(part) {
      if (!hasReasoning) {
        hasReasoning = true;
        think.classList.add('visible');
      }
      thinkBody.textContent += part;
      if (!hasContent) consultScroll();
    },
    addContent(part) {
      if (!hasContent) {
        hasContent = true;
        answer.textContent = '';
        if (hasReasoning) {
          think.classList.add('collapsed');
          thinkHead.querySelector('.chat-think-label').textContent = 'Рассуждение';
        }
      }
      answer.textContent += part;
      consultScroll();
    },
    finish() {
      if (!hasContent) {
        answer.textContent = hasReasoning
          ? 'Модель не сформировала итоговый ответ. Переформулируйте вопрос.'
          : 'Модель вернула пустой ответ. Попробуйте ещё раз.';
      }
    },
    fail(text) { answer.textContent = text; },
  };
}

async function sendConsultMessage() {
  const text = consultInput.value.trim();
  if (!text || consultBusy) return;

  consultInput.value = '';
  autoGrowConsult();
  addConsultMessage('user', text);
  consultHistory.push({ role: 'user', content: text });

  consultBusy = true;
  consultSend.disabled = true;

  const ai = createAiStreamMessage();
  let answer = '';

  try {
    const response = await fetch(API_BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: consultHistory }),
    });

    if (!response.ok || !response.body) throw new Error('bad response');

    await readNdjson(response, evt => {
      if (evt.t === 'rag') ai.setSources(evt.docs);
      else if (evt.t === 'r') ai.addReasoning(evt.d);
      else if (evt.t === 'c') { answer += evt.d; ai.addContent(evt.d); }
      else if (evt.t === 'error') ai.fail('⚠️ ' + (evt.d || 'Ошибка сервера'));
    });

    ai.finish();
    if (answer.trim()) {
      consultHistory.push({ role: 'assistant', content: answer });
    }
  } catch (err) {
    console.warn('Consult error:', err.message);
    ai.fail(
      '⚠️ Не удалось получить ответ. Убедитесь, что сервер запущен ' +
      '(npm start) и в файле .env указан рабочий API-ключ.'
    );
  } finally {
    consultBusy = false;
    consultSend.disabled = false;
    consultInput.focus();
    consultScroll();
  }
}

// Приветствие консультанта
addConsultMessage(
  'ai',
  'Здравствуйте! Я — ИИ-консультант по нормативно-правовой базе Минздрава РФ. ' +
  'Каждый ответ я формирую с RAG-поиском по базе данных НПА. ' +
  'Задайте вопрос о ФЗ-323, ФЗ-152, ФЗ-59, приказах Минздрава или кодах МКБ-10.'
);

consultSend.addEventListener('click', sendConsultMessage);
consultInput.addEventListener('input', autoGrowConsult);
consultInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendConsultMessage();
  }
});

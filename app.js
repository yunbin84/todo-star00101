import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  getDatabase,
  ref,
  push,
  update,
  remove,
  onValue,
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-database.js";

// ── Firebase 초기화 ────────────────────────────────────
const firebaseConfig = {
  apiKey: "AIzaSyAtNlnJYBoFs6JBcNYC5PzNaFR3xll7f-g",
  authDomain: "to-do-star.firebaseapp.com",
  projectId: "to-do-star",
  storageBucket: "to-do-star.firebasestorage.app",
  messagingSenderId: "945870292057",
  appId: "1:945870292057:web:68d9edc0cbd99ec34d9d48",
  measurementId: "G-EGQYVTJ3YD",
  databaseURL: "https://to-do-star-default-rtdb.asia-southeast1.firebasedatabase.app/",
};

const app    = initializeApp(firebaseConfig);
const db     = getDatabase(app);
const todosRef = ref(db, "todos");

// ── DOM ───────────────────────────────────────────────
const todoInput      = document.getElementById('todoInput');
const categorySelect = document.getElementById('categorySelect');
const dueTimeInput   = document.getElementById('dueTimeInput');
const prioritySelect = document.getElementById('prioritySelect');
const addBtn         = document.getElementById('addBtn');
const todoList       = document.getElementById('todoList');
const emptyMsg       = document.getElementById('emptyMsg');
const statsText      = document.getElementById('statsText');
const clearDoneBtn   = document.getElementById('clearDoneBtn');
const filterBtns     = document.querySelectorAll('.filter-btn');
const clockDisplay   = document.getElementById('clockDisplay');

const editModal     = document.getElementById('editModal');
const editInput     = document.getElementById('editInput');
const editCategory  = document.getElementById('editCategory');
const editDueTime   = document.getElementById('editDueTime');
const editPriority  = document.getElementById('editPriority');
const editSaveBtn   = document.getElementById('editSaveBtn');
const editCancelBtn = document.getElementById('editCancelBtn');

let todos         = [];   // Firestore 실시간 데이터
let currentFilter = 'all';
let editingId     = null; // Firestore 문서 ID

// ── 시계 ──────────────────────────────────────────────
function updateClock() {
  const now  = new Date();
  const days = ['일','월','화','수','목','금','토'];
  const yy   = now.getFullYear();
  const mm   = now.getMonth() + 1;
  const dd   = now.getDate();
  const day  = days[now.getDay()];
  const hh   = String(now.getHours()).padStart(2, '0');
  const min  = String(now.getMinutes()).padStart(2, '0');
  const ss   = String(now.getSeconds()).padStart(2, '0');
  clockDisplay.textContent = `${yy}년 ${mm}월 ${dd}일 (${day}) ${hh}:${min}:${ss}`;
}

// ── 우선순위 계산 ──────────────────────────────────────
function calcPriority(todo) {
  if (todo.priority && todo.priority !== 'auto') {
    return { level: todo.priority, minutesLeft: null };
  }
  if (!todo.dueTime) return { level: 'none', minutesLeft: null };

  const now = new Date();
  const [h, m] = todo.dueTime.split(':').map(Number);
  const due = new Date(now);
  due.setHours(h, m, 0, 0);
  if (due < now) due.setDate(due.getDate() + 1);

  const minutesLeft = Math.round((due - now) / 60000);
  let level;
  if (minutesLeft <= 30)       level = 'critical';
  else if (minutesLeft <= 60)  level = 'high';
  else if (minutesLeft <= 180) level = 'medium';
  else                         level = 'low';

  return { level, minutesLeft };
}

function countdownText(minutesLeft) {
  if (minutesLeft === null) return '';
  if (minutesLeft < 0)  return `${Math.abs(minutesLeft)}분 초과`;
  if (minutesLeft === 0) return '지금 마감!';
  if (minutesLeft < 60) return `${minutesLeft}분 남음`;
  const h = Math.floor(minutesLeft / 60);
  const mn = minutesLeft % 60;
  return mn > 0 ? `${h}시간 ${mn}분 남음` : `${h}시간 남음`;
}

function dueLabel(todo, level) {
  if (todo.done) return { text: `⏰ ${todo.dueTime || ''}`, cls: 'due-done' };
  if (!todo.dueTime) {
    if (todo.priority === 'high')   return { text: '높음 🔴', cls: 'due-high' };
    if (todo.priority === 'medium') return { text: '보통 🟡', cls: 'due-medium' };
    if (todo.priority === 'low')    return { text: '낮음 🟢', cls: 'due-low' };
    return null;
  }
  const clsMap = { critical: 'due-critical', high: 'due-high', medium: 'due-medium', low: 'due-low' };
  return { text: `⏰ ${todo.dueTime}`, cls: clsMap[level] || 'due-none' };
}

// ── 정렬 ──────────────────────────────────────────────
const LEVEL_ORDER = { critical: 0, high: 1, medium: 2, low: 3, none: 4 };

function sortedTodos(list) {
  return [...list].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const pa = calcPriority(a);
    const pb = calcPriority(b);
    const oa = LEVEL_ORDER[pa.level];
    const ob = LEVEL_ORDER[pb.level];
    if (oa !== ob) return oa - ob;
    if (a.dueTime && b.dueTime) return a.dueTime.localeCompare(b.dueTime);
    if (a.dueTime) return -1;
    if (b.dueTime) return 1;
    return 0;
  });
}

// ── 필터 ──────────────────────────────────────────────
function getFiltered() {
  const now = new Date();
  if (currentFilter === 'active')  return todos.filter(t => !t.done);
  if (currentFilter === 'done')    return todos.filter(t => t.done);
  if (currentFilter === 'overdue') {
    return todos.filter(t => {
      if (t.done || !t.dueTime) return false;
      const [h, m] = t.dueTime.split(':').map(Number);
      const due = new Date(now); due.setHours(h, m, 0, 0);
      return due < now;
    });
  }
  return todos;
}

// ── 렌더 ──────────────────────────────────────────────
function render() {
  const filtered = sortedTodos(getFiltered());
  todoList.innerHTML = '';

  const total   = todos.length;
  const done    = todos.filter(t => t.done).length;
  const now     = new Date();
  const overdue = todos.filter(t => {
    if (t.done || !t.dueTime) return false;
    const [h, m] = t.dueTime.split(':').map(Number);
    const due = new Date(now); due.setHours(h, m, 0, 0);
    return due < now;
  }).length;
  statsText.textContent =
    `전체 ${total}개 · 완료 ${done}개` + (overdue > 0 ? ` · 🔴 기한초과 ${overdue}개` : '');

  if (filtered.length === 0) {
    emptyMsg.style.display = 'block';
    return;
  }
  emptyMsg.style.display = 'none';

  filtered.forEach(todo => {
    const { level, minutesLeft } = calcPriority(todo);
    const pClass = todo.done ? 'p-none' : `p-${level}`;
    const dl     = dueLabel(todo, level);
    const cd     = (minutesLeft !== null && !todo.done) ? countdownText(minutesLeft) : '';
    const urgent = minutesLeft !== null && minutesLeft <= 30 && !todo.done;

    const li = document.createElement('li');
    li.className = `todo-item ${pClass}`;
    li.dataset.id = todo.id;

    li.innerHTML = `
      <div class="priority-bar"></div>
      <div class="todo-check${todo.done ? ' checked' : ''}" data-id="${todo.id}" title="완료 토글"></div>
      <div class="todo-content">
        <div class="todo-text">${escapeHtml(todo.text)}</div>
        <div class="todo-meta">
          <span class="todo-category">${escapeHtml(todo.category)}</span>
          ${dl ? `<span class="todo-due ${dl.cls}">${dl.text}</span>` : ''}
          ${cd ? `<span class="todo-countdown${urgent ? ' urgent' : ''}">${cd}</span>` : ''}
        </div>
      </div>
      <div class="todo-actions">
        <button class="btn-edit" data-id="${todo.id}">수정</button>
        <button class="btn-delete" data-id="${todo.id}">삭제</button>
      </div>
    `;
    todoList.appendChild(li);
  });
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Realtime Database CRUD ─────────────────────────────
async function addTodo() {
  const text = todoInput.value.trim();
  if (!text) {
    todoInput.focus();
    todoInput.style.borderColor = '#e53935';
    setTimeout(() => (todoInput.style.borderColor = ''), 1000);
    return;
  }

  try {
    await push(todosRef, {
      text,
      category: categorySelect.value,
      dueTime:  dueTimeInput.value || null,
      priority: prioritySelect.value,
      done:     false,
      createdAt: Date.now(),
    });
    todoInput.value      = '';
    dueTimeInput.value   = '';
    prioritySelect.value = 'auto';
    todoInput.focus();
  } catch (e) {
    console.error('추가 실패:', e);
    alert(`저장 실패: ${e.message}\n\nFirebase Realtime Database 규칙을 확인해주세요.`);
  }
}

async function toggleDone(id) {
  const todo = todos.find(t => t.id === id);
  if (!todo) return;
  try {
    await update(ref(db, `todos/${id}`), { done: !todo.done });
  } catch (e) {
    console.error('수정 실패:', e);
    alert(`수정 실패: ${e.message}`);
  }
}

async function deleteTodo(id) {
  if (!confirm('이 할일을 삭제할까요?')) return;
  try {
    await remove(ref(db, `todos/${id}`));
  } catch (e) {
    console.error('삭제 실패:', e);
    alert(`삭제 실패: ${e.message}`);
  }
}

function openEdit(id) {
  const todo = todos.find(t => t.id === id);
  if (!todo) return;
  editingId = id;
  editInput.value    = todo.text;
  editCategory.value = todo.category;
  editDueTime.value  = todo.dueTime || '';
  editPriority.value = todo.priority || 'auto';
  editModal.style.display = 'flex';
  editInput.focus();
  editInput.select();
}

async function saveEdit() {
  const text = editInput.value.trim();
  if (!text) {
    editInput.focus();
    editInput.style.borderColor = '#e53935';
    setTimeout(() => (editInput.style.borderColor = ''), 1000);
    return;
  }
  await update(ref(db, `todos/${editingId}`), {
    text,
    category: editCategory.value,
    dueTime:  editDueTime.value || null,
    priority: editPriority.value,
  });
  closeModal();
}

function closeModal() {
  editModal.style.display = 'none';
  editingId = null;
}

// ── Realtime Database 실시간 리스너 ───────────────────
onValue(todosRef, snapshot => {
  const data = snapshot.val();
  todos = data
    ? Object.entries(data)
        .map(([id, val]) => ({ id, ...val }))
        .sort((a, b) => b.createdAt - a.createdAt)
    : [];
  render();
});

// ── 이벤트 ────────────────────────────────────────────
addBtn.addEventListener('click', addTodo);

todoInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing) addTodo();
});

todoList.addEventListener('click', e => {
  const id = e.target.dataset.id;
  if (!id) return;
  if (e.target.classList.contains('todo-check'))   toggleDone(id);
  else if (e.target.classList.contains('btn-edit'))   openEdit(id);
  else if (e.target.classList.contains('btn-delete')) deleteTodo(id);
});

filterBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    filterBtns.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentFilter = btn.dataset.filter;
    render();
  });
});

clearDoneBtn.addEventListener('click', async () => {
  const doneTodos = todos.filter(t => t.done);
  if (doneTodos.length === 0) return alert('완료된 항목이 없습니다.');
  if (!confirm(`완료된 항목 ${doneTodos.length}개를 삭제할까요?`)) return;
  await Promise.all(doneTodos.map(t => remove(ref(db, `todos/${t.id}`))));
});

editSaveBtn.addEventListener('click', saveEdit);
editCancelBtn.addEventListener('click', closeModal);

editInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing) saveEdit();
  if (e.key === 'Escape') closeModal();
});

editModal.addEventListener('click', e => {
  if (e.target === editModal) closeModal();
});

// ── 시계 & 우선순위 갱신 ──────────────────────────────
updateClock();
setInterval(updateClock, 1000);
setInterval(render, 60000);

import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  startAfter,
  writeBatch
} from 'firebase/firestore';
import {
  getAdminDb,
  onAdminAuthChange,
  signInAdminWithGoogle,
  signOutAdmin
} from './auth.js';

const ADMIN_UID = '5Dr3M4fXpqgeRzRBoPiLwuNmqYi2';
const PAGE_SIZE = 50;
const DELETE_BATCH_SIZE = 400;
const USER_COLLECTIONS = ['categories', 'expenses', 'incomes', 'budgets', 'recurring', 'accounts'];
const SENSITIVE_FIELD = /password|credential|token|secret|api.?key/i;
const $ = (id) => document.getElementById(id);
const users = new Map();

let lastUserDoc = null;
let hasMoreUsers = true;
let loadingUsers = false;
let selectedUser = null;

function setStatus(message = '', kind = 'info') {
  const status = $('admin-status');
  status.textContent = message;
  status.dataset.kind = kind;
  status.hidden = !message;
}

function setPanel(panelId) {
  ['sign-in-panel', 'denied-panel', 'dashboard'].forEach((id) => {
    $(id).hidden = id !== panelId;
  });
}

function formatCurrency(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function formatDate(value) {
  const date = value && typeof value.toDate === 'function'
    ? value.toDate()
    : typeof value === 'string' && !/^\d+$/.test(value)
      ? new Date(value)
      : new Date(Number(value));
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function safeData(value) {
  if (Array.isArray(value)) return value.map((item) => safeData(item));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_FIELD.test(key) ? '[redacted]' : safeData(item)
    ])
  );
}

function addCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  row.append(cell);
  return cell;
}

function profileName(profile) {
  return String(profile.fullName || 'Unnamed user');
}

function renderUsers() {
  const body = $('user-rows');
  const search = $('user-search').value.trim().toLowerCase();
  body.replaceChildren();

  const visibleUsers = [...users.values()].filter((profile) =>
    `${profileName(profile)} ${profile.uid}`.toLowerCase().includes(search)
  );

  visibleUsers.forEach((profile) => {
    const row = document.createElement('tr');
    addCell(row, profileName(profile));
    addCell(row, profile.uid);
    addCell(row, formatCurrency(profile.monthlyBudget));

    const actionCell = document.createElement('td');
    const openButton = document.createElement('button');
    openButton.className = 'button button-quiet';
    openButton.type = 'button';
    openButton.textContent = 'View';
    openButton.addEventListener('click', () => {
      loadUserDetails(profile).catch((error) => {
        setStatus(error.message || 'Could not load this profile.', 'error');
      });
    });
    actionCell.append(openButton);
    row.append(actionCell);
    body.append(row);
  });

  $('empty-users').hidden = visibleUsers.length > 0;
  $('load-more').hidden = !hasMoreUsers || Boolean(search);
}

async function loadUsers(reset = false) {
  if (loadingUsers) return;
  const db = getAdminDb();
  if (!db) throw new Error('Firebase is not configured for this build.');

  if (reset) {
    users.clear();
    lastUserDoc = null;
    hasMoreUsers = true;
  }
  if (!hasMoreUsers) return;

  loadingUsers = true;
  $('refresh-users').disabled = true;
  $('load-more').disabled = true;
  setStatus('Loading Firestore profiles…');

  try {
    const constraints = [orderBy(documentId())];
    if (lastUserDoc) constraints.push(startAfter(lastUserDoc));
    constraints.push(limit(PAGE_SIZE));

    const snapshot = await getDocsFromServer(
      query(collection(db, 'users'), ...constraints)
    );
    snapshot.docs.forEach((userDoc) => {
      users.set(userDoc.id, { uid: userDoc.id, ...userDoc.data() });
    });
    if (snapshot.docs.length) lastUserDoc = snapshot.docs[snapshot.docs.length - 1];
    hasMoreUsers = snapshot.docs.length === PAGE_SIZE;
    renderUsers();
    setStatus(`${users.size} Firestore profile${users.size === 1 ? '' : 's'} loaded.`);
  } finally {
    loadingUsers = false;
    $('refresh-users').disabled = false;
    $('load-more').disabled = false;
  }
}

function recordSummary(collectionName, record) {
  const data = record.data;
  const amount = data.amt ?? data.amount;
  const amountText = amount == null ? '' : ` · ${formatCurrency(amount)}`;
  const label = data.cat || data.categoryName || data.source || data.name || '';
  const dateValue = data.t || data.createdAt || data.nextRunDate;
  const dateText = dateValue ? ` · ${formatDate(dateValue)}` : '';
  return `${record.id}${label ? ` · ${label}` : ''}${amountText}${dateText}`;
}

function renderProfile(profile) {
  const safeProfile = {
    fullName: profile.fullName || '',
    monthlyBudget: profile.monthlyBudget ?? null,
    theme: profile.theme || '',
    paymentModes: profile.paymentModes || [],
    createdAt: profile.createdAt ?? null,
    updatedAt: profile.updatedAt ?? null
  };
  const section = document.createElement('section');
  section.className = 'profile-data';
  const heading = document.createElement('h3');
  heading.textContent = 'Profile';
  const data = document.createElement('pre');
  data.textContent = JSON.stringify(safeData(safeProfile), null, 2);
  section.append(heading, data);
  $('profile-data').replaceChildren(section);
}

function renderRecords(collectionSnapshots) {
  const root = $('record-sections');
  root.replaceChildren();
  collectionSnapshots.forEach(({ name, snapshot }) => {
    const section = document.createElement('section');
    section.className = 'record-group';
    const heading = document.createElement('h3');
    heading.textContent = `${name} (${snapshot.size})`;
    section.append(heading);

    if (snapshot.empty) {
      const empty = document.createElement('p');
      empty.textContent = 'No records.';
      section.append(empty);
    } else {
      snapshot.docs.forEach((record) => {
        const details = document.createElement('details');
        details.className = 'record-card';
        const summary = document.createElement('summary');
        summary.textContent = recordSummary(name, {
          id: record.id,
          data: record.data()
        });
        const content = document.createElement('pre');
        content.textContent = JSON.stringify(safeData(record.data()), null, 2);
        details.append(summary, content);
        section.append(details);
      });
    }
    root.append(section);
  });
}

async function loadUserDetails(profile) {
  const db = getAdminDb();
  if (!db) throw new Error('Firebase is not configured for this build.');
  selectedUser = profile;
  document.querySelector('.admin-grid').classList.add('has-selection');
  $('user-detail').hidden = false;
  $('detail-title').textContent = profileName(profile);
  $('detail-uid').textContent = `Firebase UID: ${profile.uid}`;
  $('profile-data').textContent = 'Loading profile…';
  $('record-sections').replaceChildren();
  $('delete-user').disabled = true;
  setStatus(`Loading records for ${profileName(profile)}…`);

  try {
    const snapshots = await Promise.all(
      USER_COLLECTIONS.map(async (name) => ({
        name,
        snapshot: await getDocsFromServer(
          collection(db, 'users', profile.uid, name)
        )
      }))
    );
    renderProfile(profile);
    renderRecords(snapshots);
    $('delete-user').disabled = false;
    setStatus(`Loaded ${snapshots.reduce((count, item) => count + item.snapshot.size, 0)} records for ${profileName(profile)}.`);
  } catch (error) {
    $('profile-data').textContent = '';
    $('delete-user').disabled = false;
    throw error;
  }
}

async function deleteUserFirestoreData(userId) {
  const db = getAdminDb();
  if (!db) throw new Error('Firebase is not configured for this build.');
  let deletedCount = 0;

  for (const collectionName of USER_COLLECTIONS) {
    const snapshot = await getDocsFromServer(
      collection(db, 'users', userId, collectionName)
    );
    for (let offset = 0; offset < snapshot.docs.length; offset += DELETE_BATCH_SIZE) {
      const batch = writeBatch(db);
      snapshot.docs
        .slice(offset, offset + DELETE_BATCH_SIZE)
        .forEach((record) => batch.delete(record.ref));
      await batch.commit();
      deletedCount += Math.min(DELETE_BATCH_SIZE, snapshot.docs.length - offset);
    }
  }

  await deleteDoc(doc(db, 'users', userId));
  return deletedCount + 1;
}

$('sign-in').addEventListener('click', async () => {
  $('sign-in').disabled = true;
  setStatus('Opening Google sign-in…');
  try {
    await signInAdminWithGoogle();
  } catch (error) {
    setStatus(error.message || 'Google sign-in failed.', 'error');
  } finally {
    $('sign-in').disabled = false;
  }
});

async function performSignOut() {
  try {
    await signOutAdmin();
    window.location.reload();
  } catch (error) {
    setStatus(error.message || 'Could not sign out.', 'error');
  }
}

$('sign-out').addEventListener('click', performSignOut);
$('denied-sign-out').addEventListener('click', performSignOut);
$('refresh-users').addEventListener('click', () => {
  loadUsers(true).catch((error) => setStatus(error.message || 'Could not load profiles.', 'error'));
});
$('load-more').addEventListener('click', () => {
  loadUsers().catch((error) => setStatus(error.message || 'Could not load more profiles.', 'error'));
});
$('user-search').addEventListener('input', renderUsers);

$('delete-user').addEventListener('click', async () => {
  if (!selectedUser) return;
  const target = selectedUser;
  const approved = window.confirm(
    `Permanently delete the Firestore profile and all known financial records for ${profileName(target)} (${target.uid})? Their Firebase Authentication login will remain. Local browser caches are not removed.`
  );
  if (!approved) return;

  $('delete-user').disabled = true;
  setStatus(`Deleting Firestore data for ${profileName(target)}…`);
  try {
    const deletedCount = await deleteUserFirestoreData(target.uid);
    users.delete(target.uid);
    selectedUser = null;
    $('user-detail').hidden = true;
    document.querySelector('.admin-grid').classList.remove('has-selection');
    renderUsers();
    setStatus(`Deleted ${deletedCount} Firestore documents. The Firebase Authentication account was not changed.`, 'success');
  } catch (error) {
    setStatus(`Deletion was incomplete or failed: ${error.message || 'Unknown Firestore error'}. You may retry this account.`, 'error');
  } finally {
    $('delete-user').disabled = false;
  }
});

$('theme-toggle').addEventListener('click', () => {
  const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nextTheme;
  $('theme-toggle').textContent = nextTheme === 'dark' ? 'Light mode' : 'Dark mode';
  $('theme-toggle').setAttribute('aria-pressed', String(nextTheme === 'dark'));
  try {
    localStorage.setItem('rupeeflow_theme', nextTheme);
  } catch {
    setStatus('Theme changed for this page only; browser storage is unavailable.', 'error');
  }
});

$('theme-toggle').textContent = document.documentElement.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode';
$('theme-toggle').setAttribute('aria-pressed', String(document.documentElement.dataset.theme === 'dark'));

onAdminAuthChange((user) => {
  $('sign-out').hidden = !user;
  $('admin-identity').hidden = !user;
  if (!user) {
    setPanel('sign-in-panel');
    $('admin-identity').textContent = '';
    return;
  }

  $('admin-identity').textContent = user.email || user.displayName || 'Signed in';
  if (user.uid !== ADMIN_UID) {
    setPanel('denied-panel');
    setStatus('This account is not authorized for the admin page.', 'error');
    return;
  }

  setPanel('dashboard');
  loadUsers(true).catch((error) => setStatus(error.message || 'Could not load Firestore profiles.', 'error'));
});

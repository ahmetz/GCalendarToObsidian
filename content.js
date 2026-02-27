// GCalendar to Obsidian - content.js
// Injects an Obsidian button into Google Calendar event detail popups.

const BUTTON_CLASS = 'gcal-obsidian-btn';

// ---------------------------------------------------------------------------
// MutationObserver: watch for event popups being added to the DOM
// ---------------------------------------------------------------------------
const observer = new MutationObserver(mutations => {
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      if (node.matches('[role="dialog"]')) {
        scheduleInject(node);
      } else {
        node.querySelectorAll('[role="dialog"]').forEach(scheduleInject);
      }
    }
  }
});

observer.observe(document.body, { childList: true, subtree: true });

// Give Google Calendar a moment to finish rendering the popup content
// before we try to read and modify it.
function scheduleInject(dialog) {
  setTimeout(() => tryInjectButton(dialog), 300);
}

// ---------------------------------------------------------------------------
// Button injection
// ---------------------------------------------------------------------------
function tryInjectButton(dialog) {
  if (!dialog.isConnected) return;
  if (dialog.querySelector(`.${BUTTON_CLASS}`)) return;

  // Only act on event detail dialogs.  Google Calendar also opens dialogs
  // for settings, quick-add, etc.  We detect event popups by checking for
  // a toolbar that contains the standard action buttons (edit / delete /
  // close).  Other dialogs typically have a different button layout.
  const toolbar = findActionToolbar(dialog);
  if (!toolbar) return;

  const btn = createObsidianButton(dialog);

  // Insert our button just before the close button so it sits at the end
  // of the toolbar without disrupting the standard button order.
  const closeBtn = findCloseButton(toolbar);
  if (closeBtn) {
    toolbar.insertBefore(btn, closeBtn);
  } else {
    toolbar.appendChild(btn);
  }
}

// The action toolbar is the first container in the dialog that holds
// multiple icon-only <button> elements (edit, delete, close, etc.).
function findActionToolbar(dialog) {
  const allButtons = Array.from(dialog.querySelectorAll('button'));
  if (allButtons.length === 0) return null;

  // Walk up from the first button until we find a container that holds ≥2
  // sibling buttons – that is the toolbar row.
  for (const btn of allButtons) {
    const parent = btn.parentElement;
    if (parent && parent.querySelectorAll('button').length >= 2) {
      return parent;
    }
  }
  return null;
}

function findCloseButton(toolbar) {
  return (
    toolbar.querySelector('[aria-label="Close"]') ||
    toolbar.querySelector('[aria-label="close"]') ||
    toolbar.querySelector('[data-tooltip="Close"]') ||
    // Last button in the toolbar is usually the close (×) button
    toolbar.querySelectorAll('button')[toolbar.querySelectorAll('button').length - 1] ||
    null
  );
}

function createObsidianButton(dialog) {
  const btn = document.createElement('button');
  btn.className = BUTTON_CLASS;
  btn.title = 'Open in Obsidian';
  btn.setAttribute('aria-label', 'Open in Obsidian');
  btn.innerHTML = obsidianIconSVG();

  btn.addEventListener('click', async e => {
    e.stopPropagation();
    e.preventDefault();
    await openInObsidian(dialog);
  });

  return btn;
}

// ---------------------------------------------------------------------------
// Event data extraction
// ---------------------------------------------------------------------------
function extractEventData(dialog) {
  const title = extractTitle(dialog);
  const { isoDate, timeRange, dateLabel } = extractDateTime(dialog);
  const attendees = extractAttendees(dialog);
  const description = extractDescription(dialog, title);

  return { title, isoDate, timeRange, dateLabel, attendees, description };
}

// --- Title ---
function extractTitle(dialog) {
  // Prefer the dialog's accessible name first (most reliable across versions)
  const ariaLabel = dialog.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim() !== '') return ariaLabel.trim();

  for (const sel of ['[role="heading"]', 'h1', 'h2', 'h3']) {
    const el = dialog.querySelector(sel);
    const text = el?.textContent?.trim();
    if (text) return text;
  }
  return 'Untitled Event';
}

// --- Date / Time ---
// Google Calendar renders date+time as a single text block such as:
//   "Monday, February 27, 2026 ⋅ 2:00 – 3:00 PM"
//   "Monday, February 27, 2026 ⋅ All day"
const DATE_TIME_RE =
  /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+([A-Za-z]+ \d{1,2}, \d{4})([^]*?(?:\d{1,2}:\d{2}\s*(?:AM|PM)?\s*[–\-]\s*\d{1,2}:\d{2}\s*(?:AM|PM)?|\bAll day\b))?/i;

function extractDateTime(dialog) {
  const text = dialog.innerText || dialog.textContent || '';
  const match = text.match(DATE_TIME_RE);

  if (!match) return { isoDate: todayISO(), timeRange: '', dateLabel: '' };

  const dayName = match[1];
  const datePart = match[2]; // e.g. "February 27, 2026"
  const timePart = (match[3] || '').replace(/[⋅·]/g, '').trim();

  const dateObj = new Date(datePart);
  const isoDate = isNaN(dateObj.getTime()) ? todayISO() : toISO(dateObj);
  const dateLabel = `${dayName}, ${datePart}`;

  return { isoDate, timeRange: timePart, dateLabel };
}

// --- Attendees ---
function extractAttendees(dialog) {
  const seen = new Set();
  const attendees = [];

  // Strategy 1: elements carrying explicit email data attributes
  dialog.querySelectorAll('[data-email], [email]').forEach(el => {
    const email = (el.getAttribute('data-email') || el.getAttribute('email') || '').trim();
    if (email && !seen.has(email)) {
      seen.add(email);
      const name = (el.getAttribute('data-name') || el.getAttribute('aria-label') || '').trim();
      attendees.push(name ? `${name} <${email}>` : email);
    }
  });

  // Strategy 2: scan raw text for email addresses (fallback)
  if (attendees.length === 0) {
    const raw = dialog.innerText || dialog.textContent || '';
    const matches = raw.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || [];
    matches.forEach(email => {
      if (!seen.has(email)) {
        seen.add(email);
        attendees.push(email);
      }
    });
  }

  return attendees;
}

// --- Description ---
function extractDescription(dialog, title) {
  // Walk all text-bearing elements in the dialog and look for the one
  // that looks most like a description (substantial text, not title, not
  // date/time, not an attendee list).
  const candidates = dialog.querySelectorAll('p, [data-description], [jsname]');

  for (const el of candidates) {
    const text = (el.innerText || el.textContent || '').trim();
    if (
      text.length > 30 &&
      text !== title &&
      !DATE_TIME_RE.test(text) &&
      !text.match(/^[\w.+\-]+@[\w.\-]+\.[a-z]{2,}$/i)
    ) {
      return text;
    }
  }

  return '';
}

// ---------------------------------------------------------------------------
// Obsidian note content builders
// ---------------------------------------------------------------------------
function buildFileName({ title, isoDate }) {
  const safeTitle = sanitizeFilename(title || 'Untitled');
  const date = isoDate || todayISO();
  return `${date} ${safeTitle}`;
}

function buildNoteContent({ title, isoDate, timeRange, dateLabel, attendees, description }) {
  const date = isoDate || todayISO();
  const safeTitle = (title || 'Untitled').replace(/"/g, '\\"');

  // --- YAML frontmatter ---
  const attendeeLines =
    attendees.length > 0
      ? attendees.map(a => `  - "${a.replace(/"/g, '\\"')}"`).join('\n')
      : '  - ""';

  const frontmatter =
    `---\n` +
    `title: "${safeTitle}"\n` +
    `date: ${date}\n` +
    `time: "${timeRange}"\n` +
    `attendees:\n${attendeeLines}\n` +
    `tags:\n  - meeting\n` +
    `---`;

  // --- Markdown body ---
  const detailsBlock =
    `## Details\n` +
    `- **Date:** ${dateLabel || date}\n` +
    `- **Time:** ${timeRange || '—'}\n`;

  const attendeesBlock =
    attendees.length > 0
      ? `## Attendees\n${attendees.map(a => `- ${a}`).join('\n')}\n`
      : `## Attendees\n\n`;

  const agendaBlock = description
    ? `## Agenda\n${description}\n`
    : `## Agenda\n\n`;

  const body =
    `# ${title || 'Untitled Event'}\n\n` +
    `${detailsBlock}\n` +
    `${attendeesBlock}\n` +
    `${agendaBlock}\n` +
    `## Notes\n\n\n` +
    `## Action Items\n- \n`;

  return `${frontmatter}\n\n${body}`;
}

// ---------------------------------------------------------------------------
// Open in Obsidian
// ---------------------------------------------------------------------------
async function openInObsidian(dialog) {
  const settings = await loadSettings();

  if (!settings.vaultName) {
    alert(
      'GCalendar to Obsidian: Please set your Obsidian vault name in the extension popup first.'
    );
    return;
  }

  const eventData = extractEventData(dialog);
  const noteContent = buildNoteContent(eventData);
  const fileName = buildFileName(eventData);
  const folder = (settings.folder || 'Meetings').replace(/\/$/, '');
  const filePath = `${folder}/${fileName}`;

  const uri = buildObsidianURI(settings.vaultName, filePath, noteContent);

  // Use a hidden anchor + click to reliably trigger the custom URI scheme
  // regardless of whether the browser would otherwise block window.open()
  // for non-http URLs.
  const a = document.createElement('a');
  a.href = uri;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function buildObsidianURI(vault, filePath, content) {
  // obsidian://new creates a new note with the given content.
  // All parameters must be URI-encoded.
  const base = 'obsidian://new';
  const params = new URLSearchParams({ vault, file: filePath, content });
  return `${base}?${params.toString()}`;
}

// ---------------------------------------------------------------------------
// Settings (chrome.storage.sync)
// ---------------------------------------------------------------------------
function loadSettings() {
  return new Promise(resolve =>
    chrome.storage.sync.get({ vaultName: '', folder: 'Meetings' }, resolve)
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function todayISO() {
  return toISO(new Date());
}

function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sanitizeFilename(name) {
  return name.replace(/[/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Obsidian icon SVG (diamond / crystal shape inspired by Obsidian's logo)
// ---------------------------------------------------------------------------
function obsidianIconSVG() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"
      width="18" height="18" fill="none"
      stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round">
    <!-- outer diamond -->
    <polygon points="12,2 19,8 19,16 12,22 5,16 5,8"/>
    <!-- inner highlight line -->
    <polyline points="8,8 12,5 16,8"/>
    <line x1="12" y1="5" x2="12" y2="22"/>
  </svg>`;
}

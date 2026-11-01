/**
 * Web Source Code Downloader - Frontend Application
 */

// =====================
// API Client
// =====================
const API = {
    baseUrl: '/api',

    async request(method, endpoint, data = null) {
        const options = {
            method,
            headers: { 'Content-Type': 'application/json' }
        };
        if (data) {
            options.body = JSON.stringify(data);
        }
        const response = await fetch(`${this.baseUrl}${endpoint}`, options);
        return response.json();
    },

    // Download Tasks
    createDownload: (data) => API.request('POST', '/download', data),
    getTasks: () => API.request('GET', '/tasks'),
    getTask: (id) => API.request('GET', `/tasks/${id}`),
    retryTask: (id) => API.request('POST', `/tasks/${id}/retry`),
    deleteTask: (id) => API.request('DELETE', `/tasks/${id}`),
    downloadFile: (id) => `/api/download/${id}`,

    // Groups
    getGroups: (limit = 50) => API.request('GET', `/groups?limit=${limit}`),
    getGroupTemplate: (groupId, includeAdvanced = false) => API.request(
        'GET',
        `/groups/${encodeURIComponent(groupId)}/template?includeAdvanced=${includeAdvanced ? 'true' : 'false'}`
    ),

    // Schedules
    createSchedule: (data) => API.request('POST', '/schedules', data),
    getSchedules: () => API.request('GET', '/schedules'),
    updateSchedule: (id, data) => API.request('PUT', `/schedules/${id}`, data),
    deleteSchedule: (id) => API.request('DELETE', `/schedules/${id}`),

    // Settings
    getSettings: () => API.request('GET', '/settings'),
    updateSettings: (data) => API.request('PUT', '/settings', data)
};

// =====================
// State
// =====================
const state = {
    currentTab: 'download',
    tasks: [],
    schedules: [],
    groups: [],
    selectedGroupId: null,
    groupTemplate: null,
    groupTemplateBasic: null,
    groupTemplateAdvanced: null,
    groupIncludeAdvanced: false,
    settings: {
        maxConcurrent: 3
    },
    queueStatus: { queued: 0, running: 0 }
};

// =====================
// DOM Elements
// =====================
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => document.querySelectorAll(selector);

const elements = {
    // Navigation
    navBtns: $$('.nav-btn'),
    tabContents: $$('.tab-content'),

    // Download Tab
    urlInput: $('#urlInput'),
    addUrlBtn: $('#addUrlBtn'),
    batchMode: $('#batchMode'),
    batchInputGroup: $('#batchInputGroup'),
    batchUrls: $('#batchUrls'),
    importFileBtn: $('#importFileBtn'),
    fileInput: $('#fileInput'),
    importGroupBtn: $('#importGroupBtn'),
    groupModal: $('#groupModal'),
    closeGroupModal: $('#closeGroupModal'),
    groupList: $('#groupList'),
    groupAdvancedRow: $('#groupAdvancedRow'),
    groupAdvanced: $('#groupAdvanced'),
    groupPreviewHint: $('#groupPreviewHint'),
    cancelGroupImportBtn: $('#cancelGroupImportBtn'),
    confirmGroupImportBtn: $('#confirmGroupImportBtn'),
    outputFormat: $('#outputFormat'),
    renderMode: $('#renderMode'),
    timeout: $('#timeout'),
    depth: $('#depth'),
    includeImages: $('#includeImages'),
    includeCss: $('#includeCss'),
    includeJs: $('#includeJs'),
    convertLinks: $('#convertLinks'),
    userAgent: $('#userAgent'),
    customHeaders: $('#customHeaders'),
    cookies: $('#cookies'),
    proxy: $('#proxy'),
    startDownloadBtn: $('#startDownloadBtn'),

    // Tasks Tab
    refreshTasksBtn: $('#refreshTasksBtn'),
    queuedCount: $('#queuedCount'),
    runningCount: $('#runningCount'),
    taskList: $('#taskList'),

    // Schedule Tab
    addScheduleBtn: $('#addScheduleBtn'),
    scheduleList: $('#scheduleList'),
    scheduleModal: $('#scheduleModal'),
    closeScheduleModal: $('#closeScheduleModal'),
    scheduleName: $('#scheduleName'),
    schedulePreset: $('#schedulePreset'),
    scheduleCron: $('#scheduleCron'),
    scheduleUrls: $('#scheduleUrls'),
    cancelScheduleBtn: $('#cancelScheduleBtn'),
    saveScheduleBtn: $('#saveScheduleBtn'),

    // Settings Tab
    maxConcurrent: $('#maxConcurrent'),
    defaultFormat: $('#defaultFormat'),
    saveSettingsBtn: $('#saveSettingsBtn'),

    // Toast
    toastContainer: $('#toastContainer'),
    statusText: $('#statusText')
};

// =====================
// Toast Notifications
// =====================
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };

    toast.innerHTML = `
    <span class="toast-icon">${icons[type]}</span>
    <span class="toast-message">${message}</span>
  `;

    elements.toastContainer.appendChild(toast);

    setTimeout(() => {
        toast.style.animation = 'toastSlide 0.3s ease reverse';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// =====================
// Tab Navigation
// =====================
function switchTab(tabName) {
    state.currentTab = tabName;

    elements.navBtns.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    elements.tabContents.forEach(content => {
        content.classList.toggle('active', content.id === `tab-${tabName}`);
    });

    // Load data for tab
    if (tabName === 'tasks') loadTasks();
    if (tabName === 'schedule') loadSchedules();
    if (tabName === 'settings') loadSettings();
}

// =====================
// Download Functions
// =====================
function getDownloadOptions() {
    const options = {
        outputFormat: elements.outputFormat.value,
        useDynamicRendering: elements.renderMode.value === 'dynamic',
        timeout: parseInt(elements.timeout.value) * 1000,
        depth: parseInt(elements.depth.value),
        includeImages: elements.includeImages.checked,
        includeCss: elements.includeCss.checked,
        includeJs: elements.includeJs.checked,
        convertLinks: elements.convertLinks.checked
    };

    // Advanced options
    if (elements.userAgent.value) {
        options.userAgent = elements.userAgent.value;
    }

    if (elements.customHeaders.value) {
        try {
            options.headers = JSON.parse(elements.customHeaders.value);
        } catch (e) {
            showToast('自定义 Headers 格式错误', 'error');
            return null;
        }
    }

    if (elements.cookies.value) {
        try {
            options.cookies = JSON.parse(elements.cookies.value);
        } catch (e) {
            showToast('Cookies 格式错误', 'error');
            return null;
        }
    }

    if (elements.proxy.value) {
        options.proxy = elements.proxy.value;
    }

    return options;
}

async function startDownload() {
    const options = getDownloadOptions();
    if (!options) return;

    let urls = [];

    if (elements.batchMode.checked) {
        urls = elements.batchUrls.value
            .split('\n')
            .map(u => u.trim())
            .filter(u => u && u.startsWith('http'));
    } else {
        const url = elements.urlInput.value.trim();
        if (url && url.startsWith('http')) {
            urls = [url];
        }
    }

    if (urls.length === 0) {
        showToast('请输入有效的URL', 'warning');
        return;
    }

    elements.startDownloadBtn.disabled = true;
    elements.startDownloadBtn.textContent = '添加中...';

    try {
        const result = await API.createDownload({
            urls,
            options,
            batch: elements.batchMode.checked
        });

        if (result.success) {
            const groupText = result.groupId ? `，组 ID: ${result.groupId}` : '';
            showToast(`已添加 ${result.tasks.length} 个下载任务${groupText}`, 'success');
            elements.urlInput.value = '';
            elements.batchUrls.value = '';

            // Switch to tasks tab
            switchTab('tasks');
        } else {
            showToast(result.error || '添加失败', 'error');
        }
    } catch (error) {
        showToast('网络错误: ' + error.message, 'error');
    } finally {
        elements.startDownloadBtn.disabled = false;
        elements.startDownloadBtn.innerHTML = '<span class="btn-icon">▶️</span> 开始下载';
    }
}

function addSingleUrl() {
    const url = elements.urlInput.value.trim();
    if (!url) return;

    if (elements.batchMode.checked) {
        elements.batchUrls.value += (elements.batchUrls.value ? '\n' : '') + url;
        elements.urlInput.value = '';
    } else {
        startDownload();
    }
}

// =====================
// Task Functions
// =====================
async function loadTasks() {
    try {
        const result = await API.getTasks();
        state.tasks = result.tasks || [];
        state.queueStatus = result.queue || { queued: 0, running: 0 };
        renderTasks();
        updateQueueStatus();
    } catch (error) {
        showToast('加载任务失败', 'error');
    }
}

function updateQueueStatus() {
    elements.queuedCount.textContent = state.queueStatus.queued;
    elements.runningCount.textContent = state.queueStatus.running;

    if (state.queueStatus.running > 0) {
        elements.statusText.textContent = `下载中 (${state.queueStatus.running})`;
    } else {
        elements.statusText.textContent = '就绪';
    }
}

function renderTasks() {
    if (state.tasks.length === 0) {
        elements.taskList.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">📭</span>
        <p>暂无下载任务</p>
      </div>
    `;
        return;
    }

    elements.taskList.innerHTML = state.tasks.map(task => {
        const statusLabels = {
            pending: '等待中',
            running: '下载中',
            completed: '已完成',
            failed: '失败',
            cancelled: '已取消'
        };

        const url = new URL(task.url);
        const displayUrl = url.hostname + url.pathname.substring(0, 30);

        return `
      <div class="task-item" data-id="${task.id}">
        <div class="task-info">
          <div class="task-url" title="${task.url}">${displayUrl}</div>
          <div class="task-meta">
            <span class="task-status ${task.status}">${statusLabels[task.status]}</span>
            <span>${task.output_format?.toUpperCase() || 'HTML'}</span>
            ${task.error ? `<span style="color: var(--error)">错误: ${task.error}</span>` : ''}
          </div>
        </div>
        ${task.status === 'running' ? `
          <div class="task-progress">
            <div class="task-progress-bar" style="width: ${task.progress || 0}%"></div>
          </div>
        ` : ''}
        <div class="task-actions">
          ${task.status === 'completed' ? `
            <button class="btn btn-outline btn-small" onclick="downloadResult('${task.id}')" title="下载">📥</button>
          ` : ''}
          ${task.status === 'failed' ? `
            <button class="btn btn-outline btn-small" onclick="retryTask('${task.id}')" title="重试">🔄</button>
          ` : ''}
          <button class="btn btn-outline btn-small" onclick="deleteTask('${task.id}')" title="删除">🗑️</button>
        </div>
      </div>
    `;
    }).join('');
}

async function retryTask(id) {
    try {
        const result = await API.retryTask(id);
        if (result.success) {
            showToast('任务已重新加入队列', 'success');
            loadTasks();
        } else {
            showToast(result.error || '重试失败', 'error');
        }
    } catch (error) {
        showToast('网络错误', 'error');
    }
}

async function deleteTask(id) {
    if (!confirm('确定要删除此任务吗？')) return;

    try {
        const result = await API.deleteTask(id);
        if (result.success) {
            showToast('任务已删除', 'success');
            loadTasks();
        } else {
            showToast(result.error || '删除失败', 'error');
        }
    } catch (error) {
        showToast('网络错误', 'error');
    }
}

function downloadResult(id) {
    window.open(API.downloadFile(id), '_blank');
}

// =====================
// Group Import Functions
// =====================
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[char]));
}

function setBatchMode(enabled) {
    elements.batchMode.checked = enabled;
    elements.batchInputGroup.style.display = enabled ? 'block' : 'none';
}

function downloadFormHasContent() {
    return Boolean(
        elements.urlInput.value.trim()
        || elements.batchUrls.value.trim()
        || elements.userAgent.value.trim()
        || elements.customHeaders.value.trim()
        || elements.cookies.value.trim()
        || elements.proxy.value.trim()
    );
}

async function loadGroupList() {
    elements.groupList.innerHTML = `
    <div class="empty-state">
      <span class="empty-icon">⏳</span>
      <p>正在加载分组...</p>
    </div>
  `;

    try {
        const result = await API.getGroups();
        if (!Array.isArray(result.groups)) {
            throw new Error(result.error || '加载分组失败');
        }
        state.groups = result.groups;
        renderGroupList();
    } catch (error) {
        state.groups = [];
        elements.groupList.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">⚠️</span>
        <p>加载分组失败：${escapeHtml(error.message)}</p>
      </div>
    `;
    }
}

function renderGroupList() {
    if (state.groups.length === 0) {
        elements.groupList.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">🗂️</span>
        <p>暂无历史分组<br><span class="help-text">批量下载后会自动生成组 ID</span></p>
      </div>
    `;
        return;
    }

    elements.groupList.innerHTML = state.groups.map(group => {
        const selected = group.groupId === state.selectedGroupId;
        const meta = [
            group.createdAt || '未知时间',
            `${group.taskCount} 个任务`,
            `${group.completed} 完成`
        ];

        if (group.failed > 0) meta.push(`${group.failed} 失败`);
        if (group.active > 0) meta.push(`${group.active} 进行中`);

        return `
      <label class="group-option ${selected ? 'selected' : ''}" data-group-id="${escapeHtml(group.groupId)}">
        <input type="radio" name="groupSelect" value="${escapeHtml(group.groupId)}" ${selected ? 'checked' : ''}>
        <div class="group-option-main">
          <div class="group-option-title">组 ${escapeHtml(group.groupId)}</div>
          <div class="group-option-meta">${escapeHtml(meta.join(' · '))}</div>
        </div>
      </label>
    `;
    }).join('');
}

function updateGroupPreviewHint() {
    const template = state.groupTemplate;

    if (!template) {
        elements.groupPreviewHint.textContent = '';
        return;
    }

    let advancedText = '无高级选项';
    if (state.groupIncludeAdvanced) {
        advancedText = '包含 Headers / Cookies / 代理';
    } else if (template.hasAdvanced) {
        advancedText = '未导入 Headers / Cookies / 代理';
    }

    elements.groupPreviewHint.textContent = `将回填 ${template.urls.length} 个 URL；${advancedText}。`;
}

async function selectGroup(groupId) {
    state.selectedGroupId = groupId;
    state.groupTemplate = null;
    state.groupTemplateBasic = null;
    state.groupTemplateAdvanced = null;
    state.groupIncludeAdvanced = false;

    elements.groupAdvanced.checked = false;
    elements.groupAdvanced.disabled = true;
    elements.groupAdvancedRow.style.display = 'none';
    elements.confirmGroupImportBtn.disabled = true;
    elements.groupPreviewHint.textContent = '正在读取模板...';

    renderGroupList();

    try {
        const result = await API.getGroupTemplate(groupId, false);
        if (!result.success) {
            throw new Error(result.error || '读取模板失败');
        }

        state.groupTemplate = result;
        state.groupTemplateBasic = result;

        const hasAdvanced = result.hasAdvanced === true;
        elements.groupAdvancedRow.style.display = hasAdvanced ? 'flex' : 'none';
        elements.groupAdvanced.disabled = !hasAdvanced;
        elements.confirmGroupImportBtn.disabled = false;
        updateGroupPreviewHint();
    } catch (error) {
        elements.confirmGroupImportBtn.disabled = true;
        elements.groupPreviewHint.textContent = error.message;
        showToast(error.message, 'error');
    }
}

async function setGroupAdvanced(checked) {
    if (!state.selectedGroupId || !state.groupTemplateBasic) return;

    if (!checked) {
        state.groupTemplate = state.groupTemplateBasic;
        state.groupIncludeAdvanced = false;
        elements.groupAdvanced.checked = false;
        updateGroupPreviewHint();
        return;
    }

    if (state.groupTemplateAdvanced) {
        state.groupTemplate = state.groupTemplateAdvanced;
        state.groupIncludeAdvanced = true;
        elements.groupAdvanced.checked = true;
        updateGroupPreviewHint();
        return;
    }

    elements.groupAdvanced.disabled = true;

    try {
        const result = await API.getGroupTemplate(state.selectedGroupId, true);
        if (!result.success) {
            throw new Error(result.error || '读取高级选项失败');
        }

        state.groupTemplateAdvanced = result;
        state.groupTemplate = result;
        state.groupIncludeAdvanced = true;
        elements.groupAdvanced.checked = true;
        updateGroupPreviewHint();
    } catch (error) {
        state.groupTemplate = state.groupTemplateBasic;
        state.groupIncludeAdvanced = false;
        elements.groupAdvanced.checked = false;
        updateGroupPreviewHint();
        showToast(error.message, 'error');
    } finally {
        elements.groupAdvanced.disabled = false;
    }
}

function applyTaskTemplate(template, includeAdvanced = false) {
    const options = template.options || {};
    const urls = Array.isArray(template.urls)
        ? template.urls.filter(url => typeof url === 'string' && url)
        : [];

    if (urls.length === 0) {
        showToast('模板中没有可用的 URL', 'error');
        return;
    }

    const outputFormat = ['html', 'mhtml', 'zip'].includes(template.outputFormat)
        ? template.outputFormat
        : 'html';
    elements.outputFormat.value = outputFormat;

    elements.renderMode.value = options.useDynamicRendering !== false ? 'dynamic' : 'static';

    const timeoutSeconds = Math.max(
        5,
        Math.min(120, Math.round((Number(options.timeout) || 30000) / 1000))
    );
    elements.timeout.value = timeoutSeconds;

    const depth = Math.max(1, Math.min(5, Number(options.depth) || 1));
    elements.depth.value = depth;

    elements.includeImages.checked = options.includeImages !== false;
    elements.includeCss.checked = options.includeCss !== false;
    elements.includeJs.checked = options.includeJs !== false;
    elements.convertLinks.checked = options.convertLinks !== false;

    elements.userAgent.value = typeof options.userAgent === 'string' ? options.userAgent : '';

    if (includeAdvanced) {
        const headers = options.headers && typeof options.headers === 'object' && !Array.isArray(options.headers)
            ? options.headers
            : {};
        const cookies = Array.isArray(options.cookies) ? options.cookies : [];

        elements.customHeaders.value = Object.keys(headers).length
            ? JSON.stringify(headers, null, 2)
            : '';
        elements.cookies.value = cookies.length
            ? JSON.stringify(cookies, null, 2)
            : '';
        elements.proxy.value = typeof options.proxy === 'string' ? options.proxy : '';
    } else {
        elements.customHeaders.value = '';
        elements.cookies.value = '';
        elements.proxy.value = '';
    }

    if (urls.length === 1) {
        setBatchMode(false);
        elements.urlInput.value = urls[0];
        elements.batchUrls.value = '';
    } else {
        setBatchMode(true);
        elements.batchUrls.value = urls.join('\n');
        elements.urlInput.value = '';
    }

    const advancedText = includeAdvanced
        ? '（含高级选项）'
        : '（未导入 Headers/Cookies/代理）';
    showToast(`已回填 ${urls.length} 个 URL 和历史配置${advancedText}，请检查后开始下载`, 'success');
}

function openGroupImportModal() {
    state.selectedGroupId = null;
    state.groupTemplate = null;
    state.groupTemplateBasic = null;
    state.groupTemplateAdvanced = null;
    state.groupIncludeAdvanced = false;

    elements.groupAdvanced.checked = false;
    elements.groupAdvanced.disabled = true;
    elements.groupAdvancedRow.style.display = 'none';
    elements.groupPreviewHint.textContent = '';
    elements.confirmGroupImportBtn.disabled = true;
    elements.groupModal.classList.add('active');

    loadGroupList();
}

function closeGroupImportModal() {
    elements.groupModal.classList.remove('active');
}

function importGroupTemplate() {
    const template = state.groupTemplate;

    if (!template || !Array.isArray(template.urls) || template.urls.length === 0) {
        showToast('请先选择一个分组', 'warning');
        return;
    }

    if (downloadFormHasContent()) {
        const groupLabel = template.groupId ? `组 ${template.groupId}` : '该分组';
        const confirmed = confirm(
            `将用 ${groupLabel} 的 ${template.urls.length} 个 URL 和配置覆盖当前下载表单，是否继续？`
        );
        if (!confirmed) return;
    }

    applyTaskTemplate(template, state.groupIncludeAdvanced);
    closeGroupImportModal();
}

// =====================
// Schedule Functions
// =====================
async function loadSchedules() {
    try {
        const result = await API.getSchedules();
        state.schedules = result.schedules || [];
        renderSchedules();
    } catch (error) {
        showToast('加载定时任务失败', 'error');
    }
}

function renderSchedules() {
    if (state.schedules.length === 0) {
        elements.scheduleList.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">📅</span>
        <p>暂无定时任务</p>
      </div>
    `;
        return;
    }

    elements.scheduleList.innerHTML = state.schedules.map(schedule => `
    <div class="schedule-item" data-id="${schedule.id}">
      <div class="schedule-info">
        <h4>${schedule.name}</h4>
        <p>
          <span class="schedule-cron">${schedule.cron_expression}</span>
          ${schedule.urls.length} 个URL
          ${schedule.enabled ? '✅ 已启用' : '❌ 已禁用'}
        </p>
      </div>
      <div class="task-actions">
        <button class="btn btn-outline btn-small" onclick="toggleSchedule('${schedule.id}', ${!schedule.enabled})" title="${schedule.enabled ? '禁用' : '启用'}">
          ${schedule.enabled ? '⏸️' : '▶️'}
        </button>
        <button class="btn btn-outline btn-small" onclick="deleteSchedule('${schedule.id}')" title="删除">🗑️</button>
      </div>
    </div>
  `).join('');
}

function openScheduleModal() {
    elements.scheduleModal.classList.add('active');
    elements.scheduleName.value = '';
    elements.scheduleCron.value = '';
    elements.scheduleUrls.value = '';
    elements.schedulePreset.value = '';
}

function closeScheduleModal() {
    elements.scheduleModal.classList.remove('active');
}

async function saveSchedule() {
    const name = elements.scheduleName.value.trim() || '未命名任务';
    const cronExpression = elements.scheduleCron.value.trim();
    const urls = elements.scheduleUrls.value
        .split('\n')
        .map(u => u.trim())
        .filter(u => u && u.startsWith('http'));

    if (!cronExpression) {
        showToast('请输入 Cron 表达式', 'warning');
        return;
    }

    if (urls.length === 0) {
        showToast('请输入至少一个URL', 'warning');
        return;
    }

    try {
        const result = await API.createSchedule({
            name,
            cronExpression,
            urls,
            options: getDownloadOptions(),
            enabled: true
        });

        if (result.success) {
            showToast('定时任务已创建', 'success');
            closeScheduleModal();
            loadSchedules();
        } else {
            showToast(result.error || '创建失败', 'error');
        }
    } catch (error) {
        showToast('网络错误: ' + error.message, 'error');
    }
}

async function toggleSchedule(id, enabled) {
    try {
        const result = await API.updateSchedule(id, { enabled });
        if (result.success) {
            showToast(enabled ? '任务已启用' : '任务已禁用', 'success');
            loadSchedules();
        } else {
            showToast(result.error || '操作失败', 'error');
        }
    } catch (error) {
        showToast('网络错误', 'error');
    }
}

async function deleteSchedule(id) {
    if (!confirm('确定要删除此定时任务吗？')) return;

    try {
        const result = await API.deleteSchedule(id);
        if (result.success) {
            showToast('定时任务已删除', 'success');
            loadSchedules();
        } else {
            showToast(result.error || '删除失败', 'error');
        }
    } catch (error) {
        showToast('网络错误', 'error');
    }
}

// =====================
// Settings Functions
// =====================
async function loadSettings() {
    try {
        const result = await API.getSettings();
        state.settings = result;
        elements.maxConcurrent.value = result.maxConcurrent || 3;
    } catch (error) {
        console.error('Failed to load settings:', error);
    }
}

async function saveSettings() {
    try {
        const maxConcurrent = parseInt(elements.maxConcurrent.value);
        const result = await API.updateSettings({ maxConcurrent });

        if (result.success) {
            showToast('设置已保存', 'success');
        } else {
            showToast(result.error || '保存失败', 'error');
        }
    } catch (error) {
        showToast('网络错误', 'error');
    }
}

// =====================
// File Import
// =====================
function handleFileImport(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const content = e.target.result;
        const urls = content
            .split(/[\r\n,]+/)
            .map(u => u.trim())
            .filter(u => u && u.startsWith('http'));

        elements.batchUrls.value = urls.join('\n');
        showToast(`已导入 ${urls.length} 个URL`, 'success');
    };
    reader.readAsText(file);
}

// =====================
// Event Listeners
// =====================
function initEventListeners() {
    // Navigation
    elements.navBtns.forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Download Tab
    elements.addUrlBtn.addEventListener('click', addSingleUrl);
    elements.urlInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') addSingleUrl();
    });
    elements.batchMode.addEventListener('change', () => {
        elements.batchInputGroup.style.display = elements.batchMode.checked ? 'block' : 'none';
    });
    elements.importFileBtn.addEventListener('click', () => elements.fileInput.click());
    elements.fileInput.addEventListener('change', handleFileImport);
    elements.startDownloadBtn.addEventListener('click', startDownload);

    // Group import
    elements.importGroupBtn.addEventListener('click', openGroupImportModal);
    elements.closeGroupModal.addEventListener('click', closeGroupImportModal);
    elements.cancelGroupImportBtn.addEventListener('click', closeGroupImportModal);
    elements.confirmGroupImportBtn.addEventListener('click', importGroupTemplate);
    elements.groupAdvanced.addEventListener('change', (e) => {
        setGroupAdvanced(e.target.checked);
    });
    elements.groupList.addEventListener('change', (e) => {
        if (e.target.name === 'groupSelect' && e.target.checked) {
            selectGroup(e.target.value);
        }
    });

    // Tasks Tab
    elements.refreshTasksBtn.addEventListener('click', loadTasks);

    // Schedule Tab
    elements.addScheduleBtn.addEventListener('click', openScheduleModal);
    elements.closeScheduleModal.addEventListener('click', closeScheduleModal);
    elements.cancelScheduleBtn.addEventListener('click', closeScheduleModal);
    elements.saveScheduleBtn.addEventListener('click', saveSchedule);
    elements.schedulePreset.addEventListener('change', () => {
        if (elements.schedulePreset.value) {
            elements.scheduleCron.value = elements.schedulePreset.value;
        }
    });

    // Settings Tab
    elements.saveSettingsBtn.addEventListener('click', saveSettings);

    // Close modal on outside click
    elements.scheduleModal.addEventListener('click', (e) => {
        if (e.target === elements.scheduleModal) closeScheduleModal();
    });

    elements.groupModal.addEventListener('click', (e) => {
        if (e.target === elements.groupModal) closeGroupImportModal();
    });

    // Auto-refresh tasks when on tasks tab
    setInterval(() => {
        if (state.currentTab === 'tasks') {
            loadTasks();
        }
    }, 5000);
}

// =====================
// Initialize
// =====================
function init() {
    initEventListeners();
    loadSettings();
    console.log('🚀 Web Downloader initialized');
}

// Make functions available globally for inline handlers
window.retryTask = retryTask;
window.deleteTask = deleteTask;
window.downloadResult = downloadResult;
window.toggleSchedule = toggleSchedule;
window.deleteSchedule = deleteSchedule;

// Start app
document.addEventListener('DOMContentLoaded', init);

/**
 * Build a reusable download template from historical tasks.
 *
 * This module is intentionally read-only: it never touches the database or
 * the download queue. It only normalizes task options and checks that all
 * tasks in a group share the same configuration.
 */

const OUTPUT_FORMATS = new Set(['html', 'mhtml', 'zip']);

const BASE_OPTION_KEYS = [
    'useDynamicRendering',
    'timeout',
    'depth',
    'includeImages',
    'includeCss',
    'includeJs',
    'convertLinks',
    'userAgent'
];

const ADVANCED_OPTION_KEYS = ['headers', 'cookies', 'proxy'];

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function stableStringify(value) {
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }

    if (isPlainObject(value)) {
        return `{${Object.keys(value)
            .sort()
            .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
            .join(',')}}`;
    }

    return JSON.stringify(value);
}

function sortCookies(cookies) {
    return [...cookies].sort((a, b) => {
        const left = `${a?.name || ''}\u0000${a?.domain || ''}\u0000${a?.path || ''}`;
        const right = `${b?.name || ''}\u0000${b?.domain || ''}\u0000${b?.path || ''}`;
        return left.localeCompare(right);
    });
}

function parseOptions(rawOptions, taskId) {
    let options = rawOptions;

    if (typeof options === 'string') {
        try {
            options = JSON.parse(options);
        } catch {
            return {
                error: {
                    status: 422,
                    code: 'INVALID_OPTIONS',
                    error: `任务 ${taskId} 的 options 不是合法 JSON`,
                    taskId
                }
            };
        }
    }

    if (options === undefined || options === null) {
        options = {};
    }

    if (!isPlainObject(options)) {
        return {
            error: {
                status: 422,
                code: 'INVALID_OPTIONS',
                error: `任务 ${taskId} 的 options 格式不正确`,
                taskId
            }
        };
    }

    const timeout = Number(options.timeout);
    const depth = Number(options.depth);

    return {
        options: {
            useDynamicRendering: options.useDynamicRendering !== false,
            timeout: Number.isFinite(timeout) && timeout > 0 ? timeout : 30000,
            depth: Number.isFinite(depth) && depth > 0 ? depth : 1,
            includeImages: options.includeImages !== false,
            includeCss: options.includeCss !== false,
            includeJs: options.includeJs !== false,
            convertLinks: options.convertLinks !== false,
            userAgent: typeof options.userAgent === 'string' && options.userAgent.trim()
                ? options.userAgent
                : null,
            headers: isPlainObject(options.headers) ? options.headers : {},
            cookies: Array.isArray(options.cookies) ? sortCookies(options.cookies) : [],
            proxy: typeof options.proxy === 'string' ? options.proxy : ''
        }
    };
}

function hasAdvancedOptions(options) {
    return Object.keys(options.headers).length > 0
        || options.cookies.length > 0
        || options.proxy.length > 0;
}

function pickOptions(options, includeAdvanced) {
    const picked = {};

    for (const key of BASE_OPTION_KEYS) {
        picked[key] = options[key];
    }

    if (includeAdvanced) {
        for (const key of ADVANCED_OPTION_KEYS) {
            picked[key] = options[key];
        }
    }

    return picked;
}

/**
 * @param {Array<object>} tasks tasks from taskDb.getByGroup()
 * @param {{ includeAdvanced?: boolean }} options
 * @returns {{ ok: true, template: object } | { ok: false, status: number, code: string, error: string, groups?: Array, taskId?: string }}
 */
export function buildTaskTemplate(tasks, { includeAdvanced = false } = {}) {
    const entries = [];
    const warnings = [];
    let hasAdvanced = false;

    for (const task of tasks) {
        const parsed = parseOptions(task.options, task.id);

        if (parsed.error) {
            return { ok: false, ...parsed.error };
        }

        const normalized = parsed.options;
        hasAdvanced = hasAdvanced || hasAdvancedOptions(normalized);

        let outputFormat = task.output_format || 'html';
        if (!OUTPUT_FORMATS.has(outputFormat)) {
            warnings.push(`任务 ${task.id} 的输出格式 ${outputFormat} 无效，已按 HTML 处理`);
            outputFormat = 'html';
        }

        try {
            new URL(task.url);
        } catch {
            warnings.push(`任务 ${task.id} 的 URL 无效，已跳过`);
            continue;
        }

        const options = pickOptions(normalized, includeAdvanced);

        entries.push({
            taskId: task.id,
            url: task.url,
            outputFormat,
            options,
            signature: stableStringify({ outputFormat, options })
        });
    }

    if (entries.length === 0) {
        return {
            ok: false,
            status: 400,
            code: 'NO_VALID_URLS',
            error: '该组没有可用的 URL'
        };
    }

    const groups = new Map();

    for (const entry of entries) {
        if (!groups.has(entry.signature)) {
            groups.set(entry.signature, {
                outputFormat: entry.outputFormat,
                options: entry.options,
                taskIds: [],
                urls: []
            });
        }

        const group = groups.get(entry.signature);
        group.taskIds.push(entry.taskId);
        group.urls.push(entry.url);
    }

    if (groups.size > 1) {
        return {
            ok: false,
            status: 409,
            code: 'MIXED_OPTIONS',
            error: '该组内的下载选项不一致，无法生成模板',
            groups: Array.from(groups.values()).map(group => ({
                ...group,
                taskCount: group.taskIds.length
            }))
        };
    }

    const first = entries[0];

    return {
        ok: true,
        template: {
            groupId: tasks[0].group_id || null,
            urls: entries.map(entry => entry.url),
            outputFormat: first.outputFormat,
            options: first.options,
            hasAdvanced,
            advancedIncluded: includeAdvanced,
            source: {
                groupId: tasks[0].group_id || null,
                taskCount: tasks.length,
                createdAt: tasks[0].created_at || null
            },
            warnings
        }
    };
}

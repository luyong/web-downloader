/**
 * Static HTTP fetcher using Node.js fetch API
 */

/**
 * Fetch a URL using static HTTP request
 */
export async function staticFetch(url, options = {}) {
    const {
        timeout = 30000,
        headers = {},
        cookies = [],
        proxy = null
    } = options;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
        // Build headers
        const fetchHeaders = {
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5',
            'Accept-Encoding': 'gzip, deflate, br',
            'Connection': 'keep-alive',
            ...headers
        };

        // Add cookies if provided
        if (cookies.length > 0) {
            const cookieString = cookies.map(c => `${c.name}=${c.value}`).join('; ');
            fetchHeaders['Cookie'] = cookieString;
        }

        // Fetch with optional proxy
        const fetchOptions = {
            method: 'GET',
            headers: fetchHeaders,
            signal: controller.signal,
            redirect: 'follow'
        };

        // If proxy is specified, we'd need a proxy agent
        // For now, direct fetch without proxy (proxy support would require additional package)
        const response = await fetch(url, fetchOptions);

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        const contentType = response.headers.get('content-type') || 'text/html';

        // Check if it's text/html or a binary resource
        if (contentType.includes('text') || contentType.includes('javascript') || contentType.includes('json') || contentType.includes('xml')) {
            const html = await response.text();
            return {
                html,
                content: Buffer.from(html, 'utf-8'),
                contentType,
                url: response.url, // Final URL after redirects
                headers: Object.fromEntries(response.headers)
            };
        } else {
            // Binary content
            const buffer = await response.arrayBuffer();
            return {
                html: null,
                content: Buffer.from(buffer),
                contentType,
                url: response.url,
                headers: Object.fromEntries(response.headers)
            };
        }
    } finally {
        clearTimeout(timeoutId);
    }
}

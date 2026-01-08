import { chromium } from 'playwright';

let browserInstance = null;

/**
 * Get or create browser instance
 */
async function getBrowser() {
    if (!browserInstance) {
        browserInstance = await chromium.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-accelerated-2d-canvas',
                '--disable-gpu'
            ]
        });
    }
    return browserInstance;
}

/**
 * Fetch a URL using Playwright for dynamic content rendering
 */
export async function playwrightFetch(url, options = {}) {
    const {
        timeout = 60000, // Increased default timeout
        headers = {},
        cookies = [],
        proxy = null
    } = options;

    const browser = await getBrowser();

    const contextOptions = {
        userAgent: headers['User-Agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        viewport: { width: 1920, height: 1080 },
        ignoreHTTPSErrors: true
    };

    // Add proxy if specified
    if (proxy) {
        contextOptions.proxy = { server: proxy };
    }

    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();

    try {
        // Set extra headers
        if (Object.keys(headers).length > 0) {
            await page.setExtraHTTPHeaders(headers);
        }

        // Set cookies if provided
        if (cookies.length > 0) {
            const parsedUrl = new URL(url);
            const cookiesWithDomain = cookies.map(c => ({
                name: c.name,
                value: c.value,
                domain: c.domain || parsedUrl.hostname,
                path: c.path || '/'
            }));
            await context.addCookies(cookiesWithDomain);
        }

        // Collected resources during page load
        const resources = [];

        // Intercept network requests to collect resources
        page.on('response', async (response) => {
            try {
                const resourceUrl = response.url();
                const contentType = response.headers()['content-type'] || '';
                const status = response.status();

                if (status === 200 && !resourceUrl.startsWith('data:')) {
                    resources.push({
                        url: resourceUrl,
                        contentType,
                        status
                    });
                }
            } catch (error) {
                // Ignore errors when collecting resources
            }
        });

        // Try multiple wait strategies for better compatibility
        const waitStrategies = ['domcontentloaded', 'load', 'networkidle'];
        let lastError = null;

        for (const strategy of waitStrategies) {
            try {
                console.log(`尝试使用 ${strategy} 策略加载: ${url}`);
                await page.goto(url, {
                    waitUntil: strategy,
                    timeout: timeout
                });
                console.log(`✅ 成功使用 ${strategy} 策略加载页面`);
                lastError = null;
                break;
            } catch (error) {
                lastError = error;
                console.log(`⚠️ ${strategy} 策略失败: ${error.message}`);
                // If it's a navigation error, the page might still have content
                if (error.message.includes('net::') || error.message.includes('timeout')) {
                    try {
                        const content = await page.content();
                        if (content && content.length > 100) {
                            console.log('📄 尽管超时，但获取到部分页面内容');
                            lastError = null;
                            break;
                        }
                    } catch { }
                }
            }
        }

        if (lastError) {
            throw lastError;
        }

        // Wait a bit more for any lazy-loaded content
        await page.waitForTimeout(1000);

        // Get final HTML after JavaScript execution
        const html = await page.content();
        const finalUrl = page.url();

        return {
            html,
            content: Buffer.from(html, 'utf-8'),
            contentType: 'text/html',
            url: finalUrl,
            resources,
            headers: {}
        };
    } finally {
        await page.close();
        await context.close();
    }
}

/**
 * Close the browser instance
 */
export async function closeBrowser() {
    if (browserInstance) {
        await browserInstance.close();
        browserInstance = null;
    }
}

// Cleanup on process exit
process.on('exit', closeBrowser);
process.on('SIGINT', async () => {
    await closeBrowser();
    process.exit();
});

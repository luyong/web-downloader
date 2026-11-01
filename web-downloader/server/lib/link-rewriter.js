import * as cheerio from 'cheerio';

/**
 * Rewrite relative links to absolute URLs in HTML content
 */
export function rewriteLinks(html, baseUrl) {
    const $ = cheerio.load(html);

    // Check for <base> tag and use it if present
    const baseTag = $('base[href]').attr('href');
    const effectiveBase = baseTag ? new URL(baseTag, baseUrl).href : baseUrl;

    // Helper to resolve URL
    const resolveUrl = (relativeUrl) => {
        if (!relativeUrl ||
            relativeUrl.startsWith('data:') ||
            relativeUrl.startsWith('javascript:') ||
            relativeUrl.startsWith('mailto:') ||
            relativeUrl.startsWith('tel:') ||
            relativeUrl.startsWith('#')) {
            return relativeUrl;
        }

        // Already absolute
        if (relativeUrl.startsWith('http://') || relativeUrl.startsWith('https://')) {
            return relativeUrl;
        }

        try {
            return new URL(relativeUrl, effectiveBase).href;
        } catch {
            return relativeUrl;
        }
    };

    // Rewrite <a> href
    $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        $(el).attr('href', resolveUrl(href));
    });

    // Rewrite <img> src and srcset
    $('img[src]').each((_, el) => {
        const src = $(el).attr('src');
        $(el).attr('src', resolveUrl(src));

        const srcset = $(el).attr('srcset');
        if (srcset) {
            const newSrcset = srcset.split(',').map(s => {
                const parts = s.trim().split(/\s+/);
                if (parts.length >= 1) {
                    parts[0] = resolveUrl(parts[0]);
                }
                return parts.join(' ');
            }).join(', ');
            $(el).attr('srcset', newSrcset);
        }
    });

    // Rewrite <source> srcset
    $('source[srcset]').each((_, el) => {
        const srcset = $(el).attr('srcset');
        if (srcset) {
            const newSrcset = srcset.split(',').map(s => {
                const parts = s.trim().split(/\s+/);
                if (parts.length >= 1) {
                    parts[0] = resolveUrl(parts[0]);
                }
                return parts.join(' ');
            }).join(', ');
            $(el).attr('srcset', newSrcset);
        }
    });

    // Rewrite <link> href
    $('link[href]').each((_, el) => {
        const href = $(el).attr('href');
        $(el).attr('href', resolveUrl(href));
    });

    // Rewrite <script> src
    $('script[src]').each((_, el) => {
        const src = $(el).attr('src');
        $(el).attr('src', resolveUrl(src));
    });

    // Rewrite <video> and <audio> src
    $('video[src], audio[src]').each((_, el) => {
        const src = $(el).attr('src');
        $(el).attr('src', resolveUrl(src));
    });

    // Rewrite <video> and <audio> source elements
    $('video source[src], audio source[src]').each((_, el) => {
        const src = $(el).attr('src');
        $(el).attr('src', resolveUrl(src));
    });

    // Rewrite <iframe> src
    $('iframe[src]').each((_, el) => {
        const src = $(el).attr('src');
        $(el).attr('src', resolveUrl(src));
    });

    // Rewrite <embed> src
    $('embed[src]').each((_, el) => {
        const src = $(el).attr('src');
        $(el).attr('src', resolveUrl(src));
    });

    // Rewrite <object> data
    $('object[data]').each((_, el) => {
        const data = $(el).attr('data');
        $(el).attr('data', resolveUrl(data));
    });

    // Rewrite <form> action
    $('form[action]').each((_, el) => {
        const action = $(el).attr('action');
        $(el).attr('action', resolveUrl(action));
    });

    // Rewrite background images in inline styles
    $('[style*="url("]').each((_, el) => {
        let style = $(el).attr('style') || '';
        style = style.replace(/url\(['"]?([^'"\)]+)['"]?\)/gi, (match, url) => {
            return `url('${resolveUrl(url)}')`;
        });
        $(el).attr('style', style);
    });

    // Rewrite CSS in <style> tags
    $('style').each((_, el) => {
        let content = $(el).html() || '';
        content = rewriteCssUrls(content, effectiveBase);
        $(el).html(content);
    });

    return $.html();
}

/**
 * Rewrite URLs in CSS content
 */
export function rewriteCssUrls(cssContent, baseUrl) {
    return cssContent.replace(/url\(['"]?([^'"\)]+)['"]?\)/gi, (match, url) => {
        if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) {
            return match;
        }
        try {
            const resolvedUrl = new URL(url, baseUrl).href;
            return `url('${resolvedUrl}')`;
        } catch {
            return match;
        }
    });
}

const TARGET_URL_META_RE = /<meta\s+[^>]*name=["']TargetUrl["'][^>]*>/i;

/**
 * 在 <head> 内插入 <meta name="TargetUrl" content="原始下载地址">
 * 使用字符串替换而非 cheerio，避免二次 DOM 往返改动原始代码
 */
export function injectTargetUrlMeta(html, sourceUrl) {
    if (!html || !sourceUrl || TARGET_URL_META_RE.test(html)) {
        return html;
    }

    const tag = `<meta name="TargetUrl" content="${escapeAttr(sourceUrl)}">`;

    if (/<\/head\s*>/i.test(html)) {
        return html.replace(/<\/head\s*>/i, `${tag}\n</head>`);
    }
    if (/<head[^>]*>/i.test(html)) {
        return html.replace(/<head[^>]*>/i, (match) => `${match}\n${tag}`);
    }
    return `${tag}\n${html}`;
}

/**
 * 转义 HTML 属性值
 */
function escapeAttr(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

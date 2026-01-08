import * as cheerio from 'cheerio';

/**
 * Parse HTML and extract linked resources
 */
export async function parseResources(html, baseUrl, options = {}) {
    const {
        includeImages = true,
        includeCss = true,
        includeJs = true,
        includeFonts = true,
        depth = 1
    } = options;

    const $ = cheerio.load(html);
    const resources = [];
    const seen = new Set();

    // Helper to resolve URLs
    const resolveUrl = (relativeUrl) => {
        if (!relativeUrl || relativeUrl.startsWith('data:') || relativeUrl.startsWith('#')) {
            return null;
        }
        try {
            return new URL(relativeUrl, baseUrl).href;
        } catch {
            return null;
        }
    };

    // Helper to add resource
    const addResource = (url, type, element = null) => {
        if (url && !seen.has(url)) {
            seen.add(url);
            resources.push({ url, type, element });
        }
    };

    // Extract CSS stylesheets
    if (includeCss) {
        $('link[rel="stylesheet"], link[type="text/css"]').each((_, el) => {
            const href = $(el).attr('href');
            const resolvedUrl = resolveUrl(href);
            if (resolvedUrl) {
                addResource(resolvedUrl, 'css');
            }
        });

        // Inline style with @import
        $('style').each((_, el) => {
            const content = $(el).html() || '';
            const imports = content.match(/@import\s+(?:url\()?['"]?([^'"\)]+)['"]?\)?/gi);
            if (imports) {
                imports.forEach(imp => {
                    const match = imp.match(/['"]?([^'"\)]+)['"]?\)?$/);
                    if (match) {
                        const resolvedUrl = resolveUrl(match[1]);
                        if (resolvedUrl) {
                            addResource(resolvedUrl, 'css');
                        }
                    }
                });
            }
        });
    }

    // Extract JavaScript
    if (includeJs) {
        $('script[src]').each((_, el) => {
            const src = $(el).attr('src');
            const resolvedUrl = resolveUrl(src);
            if (resolvedUrl) {
                addResource(resolvedUrl, 'js');
            }
        });
    }

    // Extract images
    if (includeImages) {
        $('img[src]').each((_, el) => {
            const src = $(el).attr('src');
            const resolvedUrl = resolveUrl(src);
            if (resolvedUrl) {
                addResource(resolvedUrl, 'image');
            }

            // Also check srcset
            const srcset = $(el).attr('srcset');
            if (srcset) {
                const srcsetUrls = srcset.split(',').map(s => s.trim().split(' ')[0]);
                srcsetUrls.forEach(url => {
                    const resolvedUrl = resolveUrl(url);
                    if (resolvedUrl) {
                        addResource(resolvedUrl, 'image');
                    }
                });
            }
        });

        // Picture source elements
        $('source[srcset]').each((_, el) => {
            const srcset = $(el).attr('srcset');
            if (srcset) {
                const srcsetUrls = srcset.split(',').map(s => s.trim().split(' ')[0]);
                srcsetUrls.forEach(url => {
                    const resolvedUrl = resolveUrl(url);
                    if (resolvedUrl) {
                        addResource(resolvedUrl, 'image');
                    }
                });
            }
        });

        // Background images in inline styles
        $('[style*="background"]').each((_, el) => {
            const style = $(el).attr('style') || '';
            const urlMatch = style.match(/url\(['"]?([^'"\)]+)['"]?\)/gi);
            if (urlMatch) {
                urlMatch.forEach(match => {
                    const url = match.replace(/url\(['"]?|['"]?\)/gi, '');
                    const resolvedUrl = resolveUrl(url);
                    if (resolvedUrl) {
                        addResource(resolvedUrl, 'image');
                    }
                });
            }
        });
    }

    // Extract fonts and other linked resources
    if (includeFonts) {
        $('link[rel="preload"][as="font"], link[rel="font"]').each((_, el) => {
            const href = $(el).attr('href');
            const resolvedUrl = resolveUrl(href);
            if (resolvedUrl) {
                addResource(resolvedUrl, 'font');
            }
        });
    }

    // Extract favicon
    $('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]').each((_, el) => {
        const href = $(el).attr('href');
        const resolvedUrl = resolveUrl(href);
        if (resolvedUrl) {
            addResource(resolvedUrl, 'icon');
        }
    });

    // Extract video and audio sources
    $('video source, audio source').each((_, el) => {
        const src = $(el).attr('src');
        const resolvedUrl = resolveUrl(src);
        if (resolvedUrl) {
            addResource(resolvedUrl, 'media');
        }
    });

    $('video[src], audio[src]').each((_, el) => {
        const src = $(el).attr('src');
        const resolvedUrl = resolveUrl(src);
        if (resolvedUrl) {
            addResource(resolvedUrl, 'media');
        }
    });

    return resources;
}

/**
 * Parse CSS content and extract URL references
 */
export function parseCssUrls(cssContent, baseUrl) {
    const urls = [];
    const urlRegex = /url\(['"]?([^'"\)]+)['"]?\)/gi;
    let match;

    while ((match = urlRegex.exec(cssContent)) !== null) {
        const url = match[1];
        if (!url.startsWith('data:')) {
            try {
                const resolvedUrl = new URL(url, baseUrl).href;
                urls.push(resolvedUrl);
            } catch {
                // Invalid URL, skip
            }
        }
    }

    return urls;
}

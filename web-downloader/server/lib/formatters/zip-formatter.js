import fs from 'fs';
import path from 'path';
import archiver from 'archiver';
import mime from 'mime-types';

/**
 * Format download as ZIP archive
 */
export async function formatAsZip(taskDir, baseFilename, html, resources, sourceUrl) {
    const outputPath = path.join(taskDir, `${baseFilename}.zip`);

    return new Promise((resolve, reject) => {
        const output = fs.createWriteStream(outputPath);
        const archive = archiver('zip', {
            zlib: { level: 9 } // Maximum compression
        });

        output.on('close', () => {
            resolve(outputPath);
        });

        archive.on('error', (err) => {
            reject(err);
        });

        archive.pipe(output);

        // Add main HTML file
        archive.append(html, { name: 'index.html' });

        // Add resources in assets folder
        for (const resource of resources) {
            if (!resource.content) continue;

            try {
                const ext = getExtension(resource.url, resource.contentType);
                const filename = sanitizeFilename(getFilename(resource.url)) + ext;
                archive.append(resource.content, { name: `assets/${filename}` });
            } catch (error) {
                console.warn(`Failed to add resource to zip: ${resource.url}`);
            }
        }

        // Add info file
        const info = {
            sourceUrl,
            downloadedAt: new Date().toISOString(),
            resourceCount: resources.length
        };
        archive.append(JSON.stringify(info, null, 2), { name: 'download-info.json' });

        archive.finalize();
    });
}

/**
 * Get filename from URL
 */
function getFilename(url) {
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        const filename = path.basename(pathname) || 'resource';
        return filename.split('?')[0].split('#')[0];
    } catch {
        return 'resource';
    }
}

/**
 * Get file extension from URL or content type
 */
function getExtension(url, contentType) {
    // Try to get from URL
    try {
        const urlObj = new URL(url);
        const pathname = urlObj.pathname;
        const ext = path.extname(pathname).split('?')[0];
        if (ext && ext.length > 0 && ext.length < 10) {
            return ext;
        }
    } catch { }

    // Try to get from content type
    if (contentType) {
        const ext = mime.extension(contentType.split(';')[0]);
        if (ext) {
            return '.' + ext;
        }
    }

    return '';
}

/**
 * Sanitize filename for file system
 */
function sanitizeFilename(name) {
    return name
        .replace(/[<>:"/\\|?*]/g, '_')
        .replace(/\s+/g, '_')
        .substring(0, 100);
}

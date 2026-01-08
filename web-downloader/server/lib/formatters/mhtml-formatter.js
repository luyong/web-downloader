import fs from 'fs';
import path from 'path';

/**
 * Format download as MHTML (single file archive)
 */
export async function formatAsMhtml(taskDir, baseFilename, html, resources, sourceUrl) {
    const outputPath = path.join(taskDir, `${baseFilename}.mhtml`);

    // Generate unique boundary
    const boundary = '----=_Part_' + Date.now() + '_' + Math.random().toString(36).substring(2);

    // Build MHTML content
    let mhtmlContent = '';

    // MHTML header
    mhtmlContent += 'From: <Saved by Web Downloader>\r\n';
    mhtmlContent += `Subject: ${sourceUrl}\r\n`;
    mhtmlContent += `Date: ${new Date().toUTCString()}\r\n`;
    mhtmlContent += 'MIME-Version: 1.0\r\n';
    mhtmlContent += `Content-Type: multipart/related; boundary="${boundary}"\r\n`;
    mhtmlContent += '\r\n';
    mhtmlContent += 'This is a multi-part message in MIME format.\r\n';
    mhtmlContent += '\r\n';

    // Main HTML part
    mhtmlContent += `--${boundary}\r\n`;
    mhtmlContent += 'Content-Type: text/html; charset="utf-8"\r\n';
    mhtmlContent += 'Content-Transfer-Encoding: quoted-printable\r\n';
    mhtmlContent += `Content-Location: ${sourceUrl}\r\n`;
    mhtmlContent += '\r\n';
    mhtmlContent += encodeQuotedPrintable(html);
    mhtmlContent += '\r\n';

    // Resource parts
    for (const resource of resources) {
        if (!resource.content) continue;

        mhtmlContent += `--${boundary}\r\n`;
        mhtmlContent += `Content-Type: ${resource.contentType || 'application/octet-stream'}\r\n`;
        mhtmlContent += 'Content-Transfer-Encoding: base64\r\n';
        mhtmlContent += `Content-Location: ${resource.url}\r\n`;
        mhtmlContent += '\r\n';

        // Convert content to base64
        const base64Content = resource.content.toString('base64');
        // Split into 76-character lines
        mhtmlContent += base64Content.match(/.{1,76}/g)?.join('\r\n') || '';
        mhtmlContent += '\r\n';
    }

    // End boundary
    mhtmlContent += `--${boundary}--\r\n`;

    // Write MHTML file
    fs.writeFileSync(outputPath, mhtmlContent, 'utf-8');

    return outputPath;
}

/**
 * Encode string as quoted-printable
 */
function encodeQuotedPrintable(str) {
    const lines = [];
    let currentLine = '';

    for (let i = 0; i < str.length; i++) {
        const char = str[i];
        const code = char.charCodeAt(0);

        let encoded;
        if (code === 13 || code === 10) {
            // Keep CR and LF
            encoded = char;
        } else if (code === 9 || (code >= 32 && code <= 126 && code !== 61)) {
            // Printable ASCII (except =)
            encoded = char;
        } else {
            // Encode as =XX
            encoded = '=' + code.toString(16).toUpperCase().padStart(2, '0');
        }

        // Handle line length (max 76 chars, but we use 75 to be safe)
        if (currentLine.length + encoded.length > 75) {
            lines.push(currentLine + '=');
            currentLine = encoded;
        } else {
            currentLine += encoded;
        }

        // Handle newlines
        if (char === '\n') {
            lines.push(currentLine);
            currentLine = '';
        }
    }

    if (currentLine) {
        lines.push(currentLine);
    }

    return lines.join('\r\n');
}

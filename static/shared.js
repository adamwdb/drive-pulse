(function () {
    const THEME_KEY = 'drive-pulse-theme';

    function getStoredTheme() {
        try {
            const saved = localStorage.getItem(THEME_KEY);
            if (saved === 'dark' || saved === 'light') return saved;
        } catch (_) {}
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';
    }

    function applyTheme(theme) {
        const isDark = theme === 'dark';
        document.documentElement.classList.toggle('dark', isDark);
        try {
            localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
        } catch (_) {}
        return isDark;
    }

    function initTheme() {
        return applyTheme(getStoredTheme());
    }

    function toggleTheme() {
        const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
        return applyTheme(next);
    }

    function formatNumber(num) {
        return (num || 0).toLocaleString();
    }

    function formatBytes(bytes) {
        if (!bytes) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
        const val = bytes / Math.pow(1024, i);
        return `${val >= 100 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
    }

    function formatMimeType(mime) {
        if (!mime) return 'File';
        const exact = {
            'application/vnd.google-apps.folder': 'Folder',
            'application/vnd.google-apps.document': 'Google Doc',
            'application/vnd.google-apps.spreadsheet': 'Google Sheet',
            'application/vnd.google-apps.presentation': 'Google Slides',
            'application/vnd.google-apps.form': 'Google Form',
            'application/vnd.google-apps.drawing': 'Drawing',
            'application/vnd.google-apps.shortcut': 'Shortcut',
            'application/vnd.google-apps.script': 'Apps Script',
            'application/vnd.google-apps.site': 'Google Site',
            'application/pdf': 'PDF',
            'application/json': 'JSON',
            'text/csv': 'CSV',
            'text/plain': 'Text',
            'text/markdown': 'Markdown',
        };
        if (exact[mime]) return exact[mime];
        if (mime.startsWith('image/')) return 'Image';
        if (mime.startsWith('video/')) return 'Video';
        if (mime.startsWith('audio/')) return 'Audio';
        if (mime.includes('wordprocessingml') || mime.includes('msword')) return 'Word Doc';
        if (mime.includes('spreadsheetml') || mime.includes('ms-excel')) return 'Spreadsheet';
        if (mime.includes('presentationml') || mime.includes('ms-powerpoint')) return 'Slides';
        if (mime.includes('zip') || mime.includes('rar') || mime.includes('tar') || mime.includes('gzip') || mime.includes('7z')) return 'Archive';
        if (mime.startsWith('text/')) return 'Text';
        const sub = mime.split('/').pop() || 'File';
        const short = sub.split('.').pop() || 'File';
        return short.length > 14 ? 'File' : short.toUpperCase();
    }

    function formatRelativeTime(isoStr) {
        if (!isoStr) return 'Never synced';
        const date = new Date(isoStr);
        if (Number.isNaN(date.getTime())) return 'Never synced';
        const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
        if (diffSec < 45) return 'Just now';
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) return `${diffMin}m ago`;
        const diffHr = Math.floor(diffMin / 60);
        if (diffHr < 24) return `${diffHr}h ago`;
        const diffDays = Math.floor(diffHr / 24);
        if (diffDays < 7) return `${diffDays}d ago`;
        return date.toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    }

    function formatExactTime(isoStr) {
        if (!isoStr) return 'No sync recorded yet — click Sync to scan your Google Drive';
        const date = new Date(isoStr);
        if (Number.isNaN(date.getTime())) return 'No sync recorded yet';
        return `Last synced: ${date.toLocaleString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        })}`;
    }

    function getScoreTone(score) {
        if (score >= 90) {
            return {
                stroke: '#10b981',
                text: 'text-emerald-600 dark:text-emerald-400',
                badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/20',
                label: 'Healthy',
            };
        }
        if (score >= 70) {
            return {
                stroke: '#f59e0b',
                text: 'text-amber-600 dark:text-amber-400',
                badge: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/20',
                label: 'Needs Review',
            };
        }
        return {
            stroke: '#f43f5e',
            text: 'text-rose-600 dark:text-rose-400',
            badge: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/20',
            label: 'At Risk',
        };
    }

    function getSeverityStyles(severity) {
        switch (severity) {
            case 'Critical':
                return {
                    dot: 'bg-rose-600 dark:bg-rose-500',
                    badge: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
                };
            case 'High':
                return {
                    dot: 'bg-orange-500 dark:bg-orange-400',
                    badge: 'bg-orange-50 text-orange-700 border-orange-200/80 dark:bg-orange-500/10 dark:text-orange-300 dark:border-orange-500/25',
                };
            case 'Medium':
                return {
                    dot: 'bg-amber-500 dark:bg-amber-400',
                    badge: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
                };
            case 'Low':
                return {
                    dot: 'bg-indigo-500 dark:bg-indigo-400',
                    badge: 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
                };
            case 'Safe':
                return {
                    dot: 'bg-emerald-500 dark:bg-emerald-400',
                    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
                };
            default:
                return {
                    dot: 'bg-zinc-400',
                    badge: 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
                };
        }
    }

    function formatFolderPath(folderPath) {
        if (folderPath === 'UNORGANIZED') return 'No parent folder';
        if (folderPath === 'OUTSIDE_MY_DRIVE') return 'Folder outside My Drive';
        if (!folderPath) return 'My Drive / Root';
        return folderPath;
    }

    window.DrivePulse = {
        initTheme,
        toggleTheme,
        formatNumber,
        formatBytes,
        formatMimeType,
        formatFolderPath,
        formatRelativeTime,
        formatExactTime,
        getScoreTone,
        getSeverityStyles,
    };

    // Apply theme immediately before first paint to avoid flash
    initTheme();
})();

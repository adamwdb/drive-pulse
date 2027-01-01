const { createApp, ref, onMounted, onUnmounted, watch, computed } = Vue;
const DP = window.DrivePulse;

createApp({
    setup() {
        const stats = ref(null);
        const health = ref(null);
        const loading = ref(false);
        const error = ref(null);
        const isSyncing = ref(false);
        const isDark = ref(document.documentElement.classList.contains('dark'));
        const filter = ref('me'); // 'me' | 'others'
        const currentTab = ref('health'); // 'health' | 'summary'
        const displayScore = ref(0);
        const sharedDisplayScore = ref(0);
        const activeEmail = ref(null);
        const lastSyncedAt = ref(null);
        const clockTick = ref(0);
        const isProfileOpen = ref(false);
        const acknowledgingId = ref(null);
        let clockTimer = null;

        const displayStats = ref({
            asset_count: 0,
            folder_count: 0,
            owned_count: 0,
            shared_count: 0,
            total_size_bytes: 0,
        });

        const activeScore = computed(() =>
            filter.value === 'me' ? displayScore.value : sharedDisplayScore.value
        );

        const scoreTone = computed(() => DP.getScoreTone(activeScore.value));

        const relativeSyncTime = computed(() => {
            void clockTick.value;
            return DP.formatRelativeTime(lastSyncedAt.value);
        });

        const exactSyncTime = computed(() => DP.formatExactTime(lastSyncedAt.value));

        const storagePulse = computed(() => {
            if (!stats.value || !stats.value.mime_type_sizes) return [];
            const groups = {
                Videos: { size: 0, hex: '#f43f5e' },
                Images: { size: 0, hex: '#6366f1' },
                Documents: { size: 0, hex: '#0ea5e9' },
                Others: { size: 0, hex: '#71717a' },
            };
            const categorizeMime = (m) => {
                if (m.startsWith('video/')) return 'Videos';
                if (m.startsWith('image/')) return 'Images';
                if (['pdf', 'document', 'sheet', 'presentation', 'text'].some((t) => m.includes(t))) {
                    return 'Documents';
                }
                return 'Others';
            };
            Object.entries(stats.value.mime_type_sizes).forEach(([m, s]) => {
                if (m !== 'application/vnd.google-apps.folder') {
                    groups[categorizeMime(m)].size += s;
                }
            });
            const total = stats.value.total_size_bytes || 1;
            return Object.entries(groups).map(([name, data]) => ({
                name,
                size: data.size,
                percentage: (data.size / total) * 100,
                hex: data.hex,
            }));
        });

        const animateStats = (target) => {
            const startVals = { ...displayStats.value };
            const startTime = performance.now();
            const step = (now) => {
                const progress = Math.min((now - startTime) / 600, 1);
                const ease = progress * (2 - progress);
                Object.keys(startVals).forEach((k) => {
                    if (target[k] !== undefined) {
                        displayStats.value[k] = Math.floor(
                            startVals[k] + (target[k] - startVals[k]) * ease
                        );
                    }
                });
                if (progress < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        };

        const animateScore = (target, refVar) => {
            const start = refVar.value;
            const startTime = performance.now();
            const step = (now) => {
                const progress = Math.min((now - startTime) / 600, 1);
                const ease = progress * (2 - progress);
                refVar.value = Math.round(start + (target - start) * ease);
                if (progress < 1) requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        };

        const fetchData = async () => {
            if (loading.value) return;
            loading.value = true;
            error.value = null;
            try {
                const [sRes, hRes] = await Promise.all([
                    fetch(`/stats?owner=${filter.value}`),
                    fetch(`/health?owner=${filter.value}`),
                ]);

                if (!sRes.ok || !hRes.ok) {
                    const sErr = !sRes.ok ? await sRes.json().catch(() => ({})) : {};
                    const hErr = !hRes.ok ? await hRes.json().catch(() => ({})) : {};
                    throw new Error(sErr.detail || hErr.detail || 'Failed to load dashboard data');
                }

                const sData = await sRes.json();
                const hData = await hRes.json();

                activeEmail.value = sData.my_email;
                lastSyncedAt.value = sData.last_synced_at || null;

                const severityOrder = { Critical: 0, High: 1, Medium: 2, Low: 3 };
                hData.risk_items.sort(
                    (a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9)
                );

                stats.value = sData;
                health.value = hData;

                animateScore(hData.safety_score ?? 100, displayScore);
                animateScore(hData.shared_safety_score ?? 100, sharedDisplayScore);
                animateStats(sData);
            } catch (err) {
                console.error(err);
                error.value = err.message;
            } finally {
                loading.value = false;
            }
        };

        const toggleTheme = () => {
            isDark.value = DP.toggleTheme();
        };

        const syncData = async () => {
            isSyncing.value = true;
            error.value = null;
            try {
                const res = await fetch('/sync', { method: 'POST' });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(data.detail || 'Sync failed');
                }
                if (data.last_synced_at) {
                    lastSyncedAt.value = data.last_synced_at;
                }
                await fetchData();
            } catch (err) {
                console.error(err);
                error.value = err.message;
            } finally {
                isSyncing.value = false;
            }
        };

        const acknowledgeFile = async (id) => {
            acknowledgingId.value = id;
            error.value = null;
            try {
                const res = await fetch(`/files/${id}/acknowledge`, { method: 'POST' });
                if (!res.ok) {
                    const data = await res.json().catch(() => ({}));
                    throw new Error(data.detail || 'Failed to update file status');
                }
                await fetchData();
            } catch (err) {
                console.error(err);
                error.value = err.message;
            } finally {
                acknowledgingId.value = null;
            }
        };

        const openInDrive = (id) => window.open(`https://drive.google.com/open?id=${id}`, '_blank');

        const handleOutsideClick = (e) => {
            if (isProfileOpen.value && !e.target.closest('.profile-trigger')) {
                isProfileOpen.value = false;
            }
        };

        onMounted(() => {
            fetchData();
            window.addEventListener('click', handleOutsideClick);
            clockTimer = setInterval(() => {
                clockTick.value += 1;
            }, 30000);
        });

        onUnmounted(() => {
            window.removeEventListener('click', handleOutsideClick);
            if (clockTimer) clearInterval(clockTimer);
        });

        watch(filter, fetchData);

        return {
            stats,
            health,
            loading,
            error,
            isSyncing,
            isDark,
            filter,
            currentTab,
            activeScore,
            scoreTone,
            displayStats,
            storagePulse,
            activeEmail,
            lastSyncedAt,
            relativeSyncTime,
            exactSyncTime,
            isProfileOpen,
            acknowledgingId,
            toggleTheme,
            syncData,
            acknowledgeFile,
            openInDrive,
            formatNumber: DP.formatNumber,
            formatBytes: DP.formatBytes,
            formatMimeType: DP.formatMimeType,
            formatFolderPath: DP.formatFolderPath,
            getSeverityStyles: DP.getSeverityStyles,
        };
    },
    template: `
        <div class="min-h-screen flex flex-col">
            <!-- Top Navigation Bar -->
            <header class="sticky top-0 z-30 h-14 bg-white/85 dark:bg-[#09090b]/85 backdrop-blur-md border-b border-zinc-200/80 dark:border-zinc-800/80">
                <div class="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4">
                    <!-- Brand + Primary Nav -->
                    <div class="flex items-center gap-6">
                        <a href="/" class="flex items-center gap-2.5 group">
                            <div class="w-7 h-7 rounded-lg bg-zinc-900 dark:bg-white flex items-center justify-center shadow-sm">
                                <svg class="w-4 h-4 text-white dark:text-zinc-900" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M13 10V3L4 14h7v7l9-11h-7z" />
                                </svg>
                            </div>
                            <span class="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">Drive Pulse</span>
                        </a>

                        <div class="h-4 w-px bg-zinc-200 dark:bg-zinc-800 hidden sm:block"></div>

                        <nav class="flex items-center gap-1">
                            <a href="/" class="px-3 py-1.5 rounded-md text-xs font-medium bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-zinc-100">
                                Overview
                            </a>
                            <a :href="'/audit?owner=' + filter" class="px-3 py-1.5 rounded-md text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors">
                                Audit Explorer
                            </a>
                        </nav>
                    </div>

                    <!-- Right Actions -->
                    <div class="flex items-center gap-2 sm:gap-3">
                        <!-- Last Synced Pill -->
                        <div :title="exactSyncTime"
                             class="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/70 text-[11px] text-zinc-500 dark:text-zinc-400 font-mono tabular-nums cursor-default">
                            <svg class="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 8v4l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            <span>{{ lastSyncedAt ? 'Synced ' + relativeSyncTime : 'Never synced' }}</span>
                        </div>

                        <!-- Sync Button -->
                        <button @click="syncData"
                                :disabled="isSyncing"
                                class="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900 text-xs font-medium shadow-sm transition-colors disabled:opacity-50">
                            <svg class="w-3.5 h-3.5" :class="{ 'animate-spin': isSyncing }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                            <span>{{ isSyncing ? 'Syncing...' : 'Sync' }}</span>
                        </button>

                        <!-- Account Dropdown -->
                        <div class="relative profile-trigger">
                            <button @click="isProfileOpen = !isProfileOpen"
                                    class="inline-flex items-center gap-2 h-8 px-2.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70 transition-colors text-xs">
                                <span class="w-2 h-2 rounded-full" :class="activeEmail ? 'bg-emerald-500' : 'bg-zinc-400'"></span>
                                <span class="hidden sm:inline max-w-[140px] truncate text-zinc-700 dark:text-zinc-300 font-medium">
                                    {{ activeEmail || 'Not connected' }}
                                </span>
                                <svg class="w-3.5 h-3.5 text-zinc-400 transition-transform" :class="{ 'rotate-180': isProfileOpen }" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>

                            <div v-if="isProfileOpen"
                                 class="absolute right-0 mt-2 w-72 rounded-xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 shadow-lg p-4 z-50">
                                <div class="flex items-center gap-3">
                                    <div class="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 flex items-center justify-center font-semibold text-xs uppercase">
                                        {{ activeEmail ? activeEmail[0] : '?' }}
                                    </div>
                                    <div class="min-w-0">
                                        <p class="text-[11px] text-zinc-500 dark:text-zinc-400">Active Google Account</p>
                                        <p class="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">{{ activeEmail || 'Run Sync to connect' }}</p>
                                    </div>
                                </div>
                                <div class="my-3 h-px bg-zinc-100 dark:bg-zinc-800"></div>
                                <div class="space-y-1.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                                    <p class="font-mono">{{ exactSyncTime }}</p>
                                    <p>Read-only metadata audit stored locally in SQLite.</p>
                                </div>
                            </div>
                        </div>

                        <!-- Theme Toggle -->
                        <button @click="toggleTheme"
                                :title="isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'"
                                class="w-8 h-8 rounded-lg border border-zinc-200/80 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors">
                            <svg v-if="isDark" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                            </svg>
                            <svg v-else class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                            </svg>
                        </button>
                    </div>
                </div>
            </header>

            <!-- Main Content -->
            <main class="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8">
                <!-- Page Subheader & View Controls -->
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                    <div>
                        <h1 class="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                            {{ currentTab === 'health' ? 'Security Overview' : 'Storage Summary' }}
                        </h1>
                        <p class="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                            {{ filter === 'me' ? 'Audit posture across files you own in My Drive' : 'Visibility into files shared with you by external owners' }}
                        </p>
                    </div>

                    <div class="flex flex-wrap items-center gap-2.5">
                        <!-- Mobile Last Synced -->
                        <span :title="exactSyncTime" class="md:hidden text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                            {{ lastSyncedAt ? 'Synced ' + relativeSyncTime : 'Never synced' }}
                        </span>

                        <!-- Tab Switcher -->
                        <div class="inline-flex p-0.5 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                            <button @click="currentTab = 'health'"
                                    :class="currentTab === 'health' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm' : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'"
                                    class="px-3 py-1 rounded-md text-xs font-medium transition-all">
                                Health
                            </button>
                            <button @click="currentTab = 'summary'"
                                    :class="currentTab === 'summary' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm' : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'"
                                    class="px-3 py-1 rounded-md text-xs font-medium transition-all">
                                Storage
                            </button>
                        </div>

                        <!-- Ownership Switcher -->
                        <div class="inline-flex p-0.5 rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
                            <button @click="filter = 'me'"
                                    :class="filter === 'me' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm' : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'"
                                    class="px-3 py-1 rounded-md text-xs font-medium transition-all">
                                My Drive
                            </button>
                            <button @click="filter = 'others'"
                                    :class="filter === 'others' ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-sm' : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'"
                                    class="px-3 py-1 rounded-md text-xs font-medium transition-all">
                                Shared
                            </button>
                        </div>
                    </div>
                </div>

                <!-- Error Banner -->
                <div v-if="error" class="mb-6 p-3.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/25 flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                        <svg class="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        <p class="text-xs font-medium text-rose-800 dark:text-rose-200 truncate">{{ error }}</p>
                    </div>
                    <button @click="error = null" class="text-rose-500 hover:text-rose-700 dark:hover:text-rose-300 p-1">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>

                <!-- Initial Loading State -->
                <div v-if="loading && !health" class="py-24 flex flex-col items-center justify-center text-zinc-400">
                    <div class="w-7 h-7 border-2 border-zinc-300 dark:border-zinc-700 border-t-zinc-900 dark:border-t-zinc-100 rounded-full animate-spin mb-3"></div>
                    <p class="text-xs font-medium">Loading security posture...</p>
                </div>

                <!-- Loaded Views -->
                <template v-else-if="health && stats">
                    <!-- HEALTH TAB -->
                    <div v-show="currentTab === 'health'" class="space-y-6">
                        <!-- Top Row: Score + KPI Grid -->
                        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
                            <!-- Health Score Gauge Card -->
                            <div class="lg:col-span-4 rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-6 flex flex-col items-center justify-between shadow-sm">
                                <div class="w-full flex items-center justify-between mb-3">
                                    <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                                        {{ filter === 'me' ? 'My Drive Health' : 'Shared Asset Health' }}
                                    </span>
                                    <span class="px-2 py-0.5 rounded-full text-[11px] font-medium border" :class="scoreTone.badge">
                                        {{ scoreTone.label }}
                                    </span>
                                </div>

                                <div class="relative w-36 h-36 flex items-center justify-center my-2">
                                    <svg class="w-full h-full -rotate-90" viewBox="0 0 100 100">
                                        <circle cx="50" cy="50" r="42" stroke="currentColor" stroke-width="7" fill="transparent"
                                                class="text-zinc-100 dark:text-zinc-800" />
                                        <circle cx="50" cy="50" r="42" :stroke="scoreTone.stroke" stroke-width="7" fill="transparent"
                                                stroke-dasharray="263.89"
                                                :stroke-dashoffset="263.89 - (263.89 * activeScore / 100)"
                                                stroke-linecap="round" class="ring-progress" />
                                    </svg>
                                    <div class="absolute flex flex-col items-center">
                                        <span class="text-3xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 dark:text-zinc-100">{{ activeScore }}%</span>
                                        <span class="text-[11px] text-zinc-400 dark:text-zinc-500">Safe ratio</span>
                                    </div>
                                </div>

                                <p class="text-[11px] text-zinc-500 dark:text-zinc-400 text-center mt-2">
                                    {{ filter === 'me' ? 'Private, internal-only, or reviewed files' : 'Private items across files shared with you' }}
                                </p>
                            </div>

                            <!-- KPI Grid: My Drive -->
                            <div v-if="filter === 'me'" class="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <!-- Public Exposure -->
                                <a href="/audit?owner=me&severity=Public"
                                   class="group rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-rose-300 dark:hover:border-rose-500/40 p-5 shadow-sm transition-all flex flex-col justify-between">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Public Exposure</span>
                                        <div class="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                            </svg>
                                        </div>
                                    </div>
                                    <div class="my-3">
                                        <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {{ formatNumber(health.risk_counts.owned.public + health.risk_counts.owned.critical) }}
                                        </p>
                                    </div>
                                    <div class="flex items-center justify-between text-[11px]">
                                        <div class="flex items-center gap-2 font-mono">
                                            <span class="text-rose-600 dark:text-rose-400 font-medium">{{ formatNumber(health.risk_counts.owned.critical) }} critical</span>
                                            <span class="text-zinc-300 dark:text-zinc-700">&middot;</span>
                                            <span class="text-orange-600 dark:text-orange-400">{{ formatNumber(health.risk_counts.owned.public) }} view-only</span>
                                        </div>
                                        <span class="text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors">&rarr;</span>
                                    </div>
                                </a>

                                <!-- External Shares -->
                                <a href="/audit?owner=me&severity=Medium"
                                   class="group rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-amber-300 dark:hover:border-amber-500/40 p-5 shadow-sm transition-all flex flex-col justify-between">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">External Shares</span>
                                        <div class="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                                            </svg>
                                        </div>
                                    </div>
                                    <div class="my-3">
                                        <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {{ formatNumber(health.risk_counts.owned.external) }}
                                        </p>
                                    </div>
                                    <div class="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                                        <span>Shared outside your domain</span>
                                        <span class="text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors">&rarr;</span>
                                    </div>
                                </a>

                                <!-- Idle Shared Assets -->
                                <a href="/audit?owner=me&severity=Low"
                                   class="group rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-indigo-300 dark:hover:border-indigo-500/40 p-5 shadow-sm transition-all flex flex-col justify-between">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Idle Shared Assets</span>
                                        <div class="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                            </svg>
                                        </div>
                                    </div>
                                    <div class="my-3">
                                        <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {{ formatNumber(health.risk_counts.owned.idle) }}
                                        </p>
                                    </div>
                                    <div class="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                                        <span>Shared &amp; untouched 6+ months</span>
                                        <span class="text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors">&rarr;</span>
                                    </div>
                                </a>

                                <!-- Stale Data -->
                                <a href="/audit?owner=me&severity=Stale"
                                   class="group rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-zinc-400 dark:hover:border-zinc-600 p-5 shadow-sm transition-all flex flex-col justify-between">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Stale Data</span>
                                        <div class="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 flex items-center justify-center">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
                                            </svg>
                                        </div>
                                    </div>
                                    <div class="my-3">
                                        <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {{ formatBytes(health.risk_counts.owned.trash_bytes) }}
                                        </p>
                                    </div>
                                    <div class="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                                        <span>Files &gt;100 MB, untouched 2+ years</span>
                                        <span class="text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors">&rarr;</span>
                                    </div>
                                </a>
                            </div>

                            <!-- KPI Grid: Shared -->
                            <div v-else class="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <a href="/audit?owner=others&severity=Public"
                                   class="group rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-rose-300 dark:hover:border-rose-500/40 p-5 shadow-sm transition-all flex flex-col justify-between">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Shared Public Files</span>
                                        <div class="w-8 h-8 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                            </svg>
                                        </div>
                                    </div>
                                    <div class="my-3">
                                        <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {{ formatNumber(health.risk_counts.shared.public + health.risk_counts.shared.critical) }}
                                        </p>
                                    </div>
                                    <div class="flex items-center justify-between text-[11px]">
                                        <div class="flex items-center gap-2 font-mono">
                                            <span class="text-rose-600 dark:text-rose-400 font-medium">{{ formatNumber(health.risk_counts.shared.critical) }} critical</span>
                                            <span class="text-zinc-300 dark:text-zinc-700">&middot;</span>
                                            <span class="text-orange-600 dark:text-orange-400">{{ formatNumber(health.risk_counts.shared.public) }} view-only</span>
                                        </div>
                                        <span class="text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors">&rarr;</span>
                                    </div>
                                </a>

                                <a href="/audit?owner=others"
                                   class="group rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 hover:border-zinc-300 dark:hover:border-zinc-700 p-5 shadow-sm transition-all flex flex-col justify-between">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Total Shared Items</span>
                                        <div class="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 flex items-center justify-center">
                                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
                                            </svg>
                                        </div>
                                    </div>
                                    <div class="my-3">
                                        <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">
                                            {{ formatNumber(health.risk_counts.shared.total) }}
                                        </p>
                                    </div>
                                    <div class="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                                        <span>Owned by external collaborators</span>
                                        <span class="text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors">&rarr;</span>
                                    </div>
                                </a>

                                <div class="sm:col-span-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/70 dark:border-zinc-800/70 px-4 py-3 flex items-center gap-3 text-xs text-zinc-500 dark:text-zinc-400">
                                    <svg class="w-4 h-4 text-zinc-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                    </svg>
                                    <span>Shared files are informational only — mark-as-safe acknowledgment is limited to files you own in My Drive.</span>
                                </div>
                            </div>
                        </div>

                        <!-- Priority Security Audit Log -->
                        <section class="rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 shadow-sm overflow-hidden">
                            <div class="px-5 py-4 border-b border-zinc-200/80 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
                                <div class="flex items-center gap-2.5">
                                    <h2 class="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Priority Risk Items</h2>
                                    <span class="px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                                        {{ health.risk_items.length }}
                                    </span>
                                </div>
                                <a :href="'/audit?owner=' + filter"
                                   class="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors">
                                    <span>Open Audit Explorer</span>
                                    <span>&rarr;</span>
                                </a>
                            </div>

                            <!-- Empty State -->
                            <div v-if="health.risk_items.length === 0" class="py-14 px-6 text-center">
                                <div class="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-3">
                                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                                    </svg>
                                </div>
                                <p class="text-sm font-medium text-zinc-900 dark:text-zinc-100">No priority risks found</p>
                                <p class="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                                    {{ lastSyncedAt ? 'All exposed files in this view are resolved or reviewed.' : 'Click Sync in the top bar to scan your Google Drive.' }}
                                </p>
                            </div>

                            <!-- Table -->
                            <div v-else class="overflow-x-auto max-h-[480px] overflow-y-auto">
                                <table class="w-full text-left border-collapse">
                                    <thead class="sticky top-0 z-10 bg-zinc-50/95 dark:bg-zinc-900/95 backdrop-blur-sm border-b border-zinc-200/80 dark:border-zinc-800/80">
                                        <tr class="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                                            <th class="px-5 py-2.5">Resource</th>
                                            <th class="px-4 py-2.5">Type</th>
                                            <th class="px-4 py-2.5">Exposure</th>
                                            <th class="px-4 py-2.5">Severity</th>
                                            <th class="px-5 py-2.5 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800/70 text-xs">
                                        <tr v-for="item in health.risk_items" :key="item.id"
                                            class="hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors">
                                            <td class="px-5 py-3">
                                                <div class="flex items-center gap-2.5 min-w-0">
                                                    <span class="w-2 h-2 rounded-full shrink-0" :class="getSeverityStyles(item.severity).dot"></span>
                                                    <div class="min-w-0">
                                                        <div class="flex items-center gap-2">
                                                            <span class="font-medium text-zinc-900 dark:text-zinc-100 truncate max-w-[260px] sm:max-w-[340px]">{{ item.name }}</span>
                                                            <span v-if="!item.is_mine" class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">Shared</span>
                                                            <span v-if="item.is_unorganized" class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25 shrink-0">Unorganized</span>
                                                        </div>
                                                        <p class="text-[11px] text-zinc-400 dark:text-zinc-500 truncate max-w-[340px]">
                                                            <template v-if="item.is_mine">
                                                                {{ formatFolderPath(item.folder_path) }}
                                                            </template>
                                                            <template v-else>
                                                                {{ item.owner_email }}<span v-if="item.folder_path && item.folder_path !== 'UNORGANIZED' && item.folder_path !== 'OUTSIDE_MY_DRIVE'"> &middot; {{ item.folder_path }}</span>
                                                            </template>
                                                        </p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td class="px-4 py-3 whitespace-nowrap">
                                                <span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-300">
                                                    {{ formatMimeType(item.mime_type) }}
                                                </span>
                                            </td>
                                            <td class="px-4 py-3 text-zinc-600 dark:text-zinc-300 whitespace-nowrap">{{ item.reason }}</td>
                                            <td class="px-4 py-3 whitespace-nowrap">
                                                <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border" :class="getSeverityStyles(item.severity).badge">
                                                    {{ item.severity }}
                                                </span>
                                            </td>
                                            <td class="px-5 py-3 whitespace-nowrap text-right">
                                                <div class="inline-flex items-center justify-end gap-1.5">
                                                    <button v-if="item.is_mine"
                                                            @click="acknowledgeFile(item.id)"
                                                            :disabled="acknowledgingId === item.id"
                                                            title="Mark as reviewed & safe"
                                                            class="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-zinc-200 dark:border-zinc-700/80 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-emerald-600 dark:hover:text-emerald-400 hover:border-emerald-300 dark:hover:border-emerald-500/40 hover:bg-emerald-50/50 dark:hover:bg-emerald-500/10 transition-colors disabled:opacity-50">
                                                        <svg v-if="acknowledgingId === item.id" class="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                                                            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3"></circle>
                                                            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
                                                        </svg>
                                                        <svg v-else class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
                                                        </svg>
                                                        <span>Safe</span>
                                                    </button>
                                                    <button @click="openInDrive(item.id)"
                                                            class="inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors">
                                                        <span>Open</span>
                                                        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                                                        </svg>
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                        </section>

                        <!-- Severity Legend -->
                        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <div class="rounded-xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-3.5">
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="w-2 h-2 rounded-full bg-rose-600"></span>
                                    <span class="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Critical</span>
                                </div>
                                <p class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">Public link with full Editor access. Anyone can modify or delete.</p>
                            </div>
                            <div class="rounded-xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-3.5">
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="w-2 h-2 rounded-full bg-orange-500"></span>
                                    <span class="text-xs font-semibold text-zinc-900 dark:text-zinc-100">High</span>
                                </div>
                                <p class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">Publicly accessible with View-only permissions.</p>
                            </div>
                            <div class="rounded-xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-3.5">
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="w-2 h-2 rounded-full bg-amber-500"></span>
                                    <span class="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Medium</span>
                                </div>
                                <p class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">Shared with email addresses outside your primary domain.</p>
                            </div>
                            <div class="rounded-xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-3.5">
                                <div class="flex items-center gap-2 mb-1">
                                    <span class="w-2 h-2 rounded-full bg-indigo-500"></span>
                                    <span class="text-xs font-semibold text-zinc-900 dark:text-zinc-100">Low</span>
                                </div>
                                <p class="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">Shared files that have not been modified in over 6 months.</p>
                            </div>
                        </div>
                    </div>

                    <!-- STORAGE TAB -->
                    <div v-show="currentTab === 'summary'" class="space-y-6">
                        <!-- Top Payload + Inventory Metrics -->
                        <div class="grid grid-cols-2 lg:grid-cols-5 gap-4">
                            <div class="col-span-2 lg:col-span-1 rounded-2xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 p-5 shadow-sm flex flex-col justify-between">
                                <span class="text-xs font-medium opacity-70">Total Payload</span>
                                <p class="text-2xl font-semibold font-mono tabular-nums mt-3">{{ formatBytes(displayStats.total_size_bytes) }}</p>
                            </div>
                            <div class="rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-sm">
                                <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Files</span>
                                <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-3">{{ formatNumber(displayStats.asset_count) }}</p>
                            </div>
                            <div class="rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-sm">
                                <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Folders</span>
                                <p class="text-2xl font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-3">{{ formatNumber(displayStats.folder_count) }}</p>
                            </div>
                            <div class="rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-sm">
                                <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Owned</span>
                                <p class="text-2xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-3">{{ formatNumber(displayStats.owned_count) }}</p>
                            </div>
                            <div class="rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-5 shadow-sm">
                                <span class="text-xs font-medium text-zinc-500 dark:text-zinc-400">Shared</span>
                                <p class="text-2xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-3">{{ formatNumber(displayStats.shared_count) }}</p>
                            </div>
                        </div>

                        <!-- Storage Distribution Card -->
                        <div class="rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200/80 dark:border-zinc-800/80 p-6 shadow-sm">
                            <div class="flex items-center justify-between mb-5">
                                <div>
                                    <h2 class="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Storage Distribution</h2>
                                    <p class="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">Breakdown of file payload by category</p>
                                </div>
                                <span class="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">{{ formatBytes(displayStats.total_size_bytes) }}</span>
                            </div>

                            <!-- Stacked Bar -->
                            <div class="w-full h-3 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden flex mb-6">
                                <div v-for="item in storagePulse" :key="item.name"
                                     :style="{ width: Math.max(item.percentage, item.size > 0 ? 0.5 : 0) + '%', backgroundColor: item.hex }"
                                     :title="item.name + ': ' + formatBytes(item.size)"
                                     class="h-full transition-all duration-700 first:rounded-l-full last:rounded-r-full"></div>
                            </div>

                            <!-- Category Breakdown Rows -->
                            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                                <div v-for="item in storagePulse" :key="item.name"
                                     class="rounded-xl bg-zinc-50/80 dark:bg-zinc-900/60 border border-zinc-200/60 dark:border-zinc-800/70 p-4">
                                    <div class="flex items-center justify-between mb-2">
                                        <div class="flex items-center gap-2">
                                            <span class="w-2.5 h-2.5 rounded-full shrink-0" :style="{ backgroundColor: item.hex }"></span>
                                            <span class="text-xs font-medium text-zinc-700 dark:text-zinc-300">{{ item.name }}</span>
                                        </div>
                                        <span class="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">{{ item.percentage.toFixed(1) }}%</span>
                                    </div>
                                    <p class="text-base font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100">{{ formatBytes(item.size) }}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </template>
            </main>
        </div>
    `,
}).mount('#app');

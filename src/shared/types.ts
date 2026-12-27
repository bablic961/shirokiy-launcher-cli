export type LoaderType = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt' | 'rust' | 'bedrock';
export type AccountType = 'offline' | 'microsoft' | 'elyby' | 'custom';
export type ContentCategory = 'mod' | 'modpack' | 'resourcepack' | 'shader' | 'world';
export type CatalogSource = 'all' | 'modrinth' | 'curseforge';
export type JavaMajor = 8 | 17 | 21 | 25;

export interface SkinConfig {
  model: 'default' | 'slim';
  localPath?: string;
  capePath?: string;
  source?: 'local' | 'elyby' | 'mojang';
  previewDataUrl?: string;
  updatedAt: string;
}

export interface Account {
  id: string;
  type: AccountType;
  username: string;
  uuid: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  authServerUrl?: string;
  avatarUrl?: string;
  skin?: SkinConfig;
  active: boolean;
}

export interface JavaInstallation {
  path: string;
  javawPath: string;
  version: string;
  major: number;
  arch: string;
  vendor: string;
  source: 'system' | 'managed';
}

export interface InstalledContentItem {
  id: string;
  source: 'modrinth' | 'curseforge' | 'local';
  projectId: string;
  versionId: string;
  slug: string;
  name: string;
  type: ContentCategory;
  fileName: string;
  versionNumber: string;
  iconUrl?: string;
  categories: string[];
  enabled: boolean;
  installedAt: string;
}

export interface RustClientRelease {
  id: 'horizon' | 'pomme';
  repo: string;
  name: string;
  tag: string;
  downloadUrl: string;
  fileName: string;
  sha256Url?: string;
  description: string;
}

export interface RustMigrationItem {
  fileName: string;
  name: string;
  status: 'builtin' | 'asset' | 'incompatible';
  note: string;
}

export interface RustMigrationResult {
  instance: InstanceConfig;
  copiedWorlds: number;
  copiedResourcePacks: number;
  copiedShaderPacks: number;
  copiedServersDat: boolean;
  items: RustMigrationItem[];
  summary: {
    builtinCount: number;
    incompatibleCount: number;
  };
}

export interface InstanceConfig {
  id: string;
  name: string;
  mcVersion: string;
  loader: LoaderType;
  loaderVersion: string;
  ramMb: number;
  jvmArgs: string;
  javaPath?: string;
  nativeExecutablePath?: string;
  nativeArgs?: string;
  rustClientId?: 'horizon' | 'pomme' | 'custom';
  rustRepo?: string;
  iconColor: string;
  createdAt: string;
  lastPlayedAt?: string;
  playCount: number;
  dir: string;
  description?: string;
}

export interface LaunchHistoryEntry {
  instanceId: string;
  instanceName: string;
  mcVersion: string;
  loader: LoaderType;
  launchedAt: string;
  exitCode?: number;
  durationSec?: number;
}

export interface LauncherSettings {
  dataDir: string;
  defaultRamMb: number;
  defaultJvmArgs: string;
  curseforgeApiKey: string;
  microsoftClientId: string;
  closeBehavior: 'keep' | 'minimize';
  concurrentDownloads: number;
  boreServer: string;
  borePort: number;
  showSnapshots: boolean;
  githubSyncToken?: string;
  githubSyncRepo?: string;
  llmBaseUrl?: string;
  llmApiKey?: string;
  llmModel?: string;
}

export type HardwareTier = 'ultra' | 'high' | 'medium' | 'low' | 'potato';

export interface GpuInfo {
  name: string;
  vramMb: number;
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other';
  driverVersion?: string;
  source: 'nvidia-smi' | 'registry' | 'wmi' | 'lspci' | 'system_profiler' | 'fallback';
}

export interface HardwareProfile {
  detectedAt: string;
  platform: string;
  cpuModel: string;
  cpuCores: number;
  cpuThreads: number;
  ramTotalMb: number;
  ramFreeMb: number;
  gpu: GpuInfo;
  allGpus: GpuInfo[];
  displayWidth: number;
  displayHeight: number;
  displayRefreshHz: number;
  tier: HardwareTier;
  tierLabel: string;
  score: number;
  summary: string;
  recommendedRamMb: number;
  recommendedJvmProfile: 'zgc' | 'aikar' | 'lowram';
  recommendedGraphics: Record<string, string>;
  recommendedGraphicsSummary: {
    renderDistance: number;
    simulationDistance: number;
    graphicsMode: 'Быстрая' | 'Красивая' | 'Потрясающая';
    clouds: string;
    entityShadows: boolean;
    particles: string;
    maxFps: number;
    vsync: boolean;
  };
  recommendedShaderSlugs: string[];
}

export interface ShaderRecommendation {
  slug: string;
  projectId: string;
  title: string;
  description: string;
  iconUrl?: string;
  downloads: number;
  tierFit: 'ideal' | 'light' | 'push';
  estimatedFps: string;
  reason: string;
  alreadyInstalled: boolean;
}

export interface HardwareOptimizeOptions {
  applyGraphics: boolean;
  applyJvm: boolean;
  installShaderSlug?: string | null;
  autoInstallShaderEngine?: boolean;
}

export interface HardwareOptimizeResult {
  instanceId: string;
  instanceName: string;
  tier: HardwareTier;
  appliedGraphicsKeys: number;
  appliedJvmProfile?: string;
  appliedRamMb?: number;
  installedShaderFile?: string;
  installedShaderTitle?: string;
  installedEngineMods: string[];
  warnings: string[];
  summary: string;
}

export interface LlmProviderStatus {
  provider: 'custom' | 'ollama' | 'lmstudio' | 'pollinations' | 'offline';
  label: string;
  model: string;
  free: boolean;
  online: boolean;
}

export interface AiModSuggestion {
  item: CatalogItem;
  reason: string;
  alreadyInstalled: boolean;
}

export interface AiAdvisorRequest {
  prompt: string;
  instanceId?: string;
  mode?: 'mods' | 'shaders' | 'pack' | 'troubleshoot';
}

export interface AiAdvisorResponse {
  provider: LlmProviderStatus;
  answer: string;
  mods: AiModSuggestion[];
  shaders: ShaderRecommendation[];
  graphicsTips: string[];
  hardwareSummary: string;
}

export interface AiModpackBuildRequest {
  name: string;
  prompt: string;
  mcVersion: string;
  loader: LoaderType;
  autoTuneHardware: boolean;
  includeShader: boolean;
}

export interface AiModpackBuildResult {
  instance: InstanceConfig;
  provider: LlmProviderStatus;
  summary: string;
  installedMods: string[];
  installedShader?: string;
  warnings: string[];
  hardwareOptimized: boolean;
}

export interface LauncherAnalyticsSummary {
  totalInstances: number;
  totalMods: number;
  totalLaunches: number;
  totalPlaytimeSec: number;
  crashCount: number;
  successRatePct: number;
  mostPlayedInstanceName: string | null;
  favoriteLoader: LoaderType;
  recentLaunches: LaunchHistoryEntry[];
}

export interface CloudWorldRecord {
  slug: string;
  worldName: string;
  instanceName: string;
  mcVersion: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: string;
  downloadUrl?: string;
  tagName?: string;
}

export interface McVersionSummary {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
  releaseTime: string;
}

export interface DownloadTaskProgress {
  taskId: string;
  title: string;
  phase: string;
  downloadedBytes: number;
  totalBytes: number;
  completedFiles: number;
  totalFiles: number;
  speedBytesPerSec: number;
  status: 'active' | 'done' | 'error' | 'cancelled';
  error?: string;
}

export interface GameLogEntry {
  instanceId: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR' | 'FATAL' | 'DEBUG';
  line: string;
}

export type RepairActionType =
  | 'disable_mod'
  | 'remove_mod'
  | 'install_mod_by_query'
  | 'resolve_deps'
  | 'increase_ram'
  | 'install_java'
  | 'start_bisect';

export interface RepairAction {
  id: string;
  type: RepairActionType;
  label: string;
  description: string;
  payload?: {
    fileName?: string;
    modQuery?: string;
    ramMb?: number;
    javaMajor?: JavaMajor;
  };
}

export interface HealthIssue {
  id: string;
  severity: 'error' | 'warn';
  title: string;
  detail: string;
  action?: RepairAction;
}

export interface HealthReport {
  ok: boolean;
  scannedMods: number;
  issues: HealthIssue[];
  scannedAt: string;
}

export interface CrashAnalysisResult {
  summary: string;
  cause: string;
  severity: 'low' | 'medium' | 'high';
  suggestions: string[];
  matchedLines: string[];
  culpritFiles: string[];
  sourceFile?: string;
  actions: RepairAction[];
}

export interface BisectSession {
  instanceId: string;
  status: 'active' | 'found' | 'cancelled';
  step: number;
  estimatedTotalSteps: number;
  totalInitialMods: number;
  suspects: string[];
  activeHalf: string[];
  shelvedHalf: string[];
  culprit?: string;
  message: string;
}

export interface SnapshotSummary {
  id: string;
  label: string;
  createdAt: string;
  modCount: number;
  enabledModCount: number;
  includesWorlds: boolean;
  sizeBytes: number;
}

export interface SnapshotDiff {
  snapshotId: string;
  addedMods: string[];
  removedMods: string[];
  toggledMods: { fileName: string; from: boolean; to: boolean }[];
}

export interface CatalogItem {
  id: string;
  source: 'modrinth' | 'curseforge';
  projectId: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl?: string;
  categories: string[];
  downloads: number;
  updatedAt: string;
  type: ContentCategory;
  loaders: string[];
  gameVersions: string[];
  score?: number;
  reason?: string;
}

export interface CatalogSearchParams {
  query: string;
  source: CatalogSource;
  type: ContentCategory;
  mcVersion?: string;
  loader?: LoaderType;
  category?: string;
  limit?: number;
  offset?: number;
  sort?: 'relevance' | 'downloads' | 'updated';
}

export interface CatalogSearchResult {
  items: CatalogItem[];
  total: number;
  sourceWarnings: string[];
}

export interface SynergySuggestion {
  key: string;
  title: string;
  description: string;
  reason: string;
  source: 'modrinth';
  projectId: string;
  slug: string;
  iconUrl?: string;
  categories: string[];
  type: ContentCategory;
}

export interface PlayerProfileSummary {
  topTags: { tag: string; label: string; score: number }[];
  totalInstances: number;
  totalMods: number;
  totalLaunches: number;
  preferredLoader: LoaderType;
  preferredMcVersion: string;
}

export interface RecommendationsPayload {
  profile: PlayerProfileSummary;
  forYou: CatalogItem[];
  trendingPacks: CatalogItem[];
  warnings: string[];
}

export interface LanWorldInfo {
  motd: string;
  port: number;
  lastSeen: number;
}

export interface RoomMetadata {
  roomName: string;
  hostName: string;
  mcVersion: string;
  loader: LoaderType;
  mods: string[];
  createdAt: string;
}

export interface CompatibilityReport {
  versionMatch: boolean;
  loaderMatch: boolean;
  hostMcVersion: string;
  clientMcVersion: string;
  hostLoader: LoaderType;
  clientLoader: LoaderType;
  missingMods: string[];
  extraMods: string[];
  compatible: boolean;
}

export interface CoopSessionStatus {
  mode: 'idle' | 'hosting' | 'joined';
  inviteCode?: string;
  endpointHost?: string;
  endpointPort?: number;
  tunnelType?: 'bore' | 'lan';
  localPort?: number;
  mcLanPort?: number;
  peersConnected: number;
  bytesSent: number;
  bytesReceived: number;
  metadata?: RoomMetadata;
  message?: string;
  error?: string;
}

export interface InstallResult {
  installed: InstalledContentItem[];
  dependenciesInstalled: number;
  dependencyNames: string[];
  warnings: string[];
}

export interface JoinRoomResult {
  status: CoopSessionStatus;
  compatibility: CompatibilityReport;
  serversDatUpdated: boolean;
}

export interface ShirokiyAPI {
  // App & window
  windowMinimize: () => Promise<void>;
  windowMaximize: () => Promise<void>;
  windowClose: () => Promise<void>;
  openPath: (targetPath: string) => Promise<void>;
  pickFile: (filters: { name: string; extensions: string[] }[]) => Promise<string | null>;
  pickDirectory: () => Promise<string | null>;

  // Settings & System
  getSettings: () => Promise<LauncherSettings>;
  updateSettings: (partial: Partial<LauncherSettings>) => Promise<LauncherSettings>;
  getSystemMemoryMb: () => Promise<number>;
  getHistory: () => Promise<LaunchHistoryEntry[]>;

  // Java
  detectJava: () => Promise<JavaInstallation[]>;
  installJava: (major: JavaMajor) => Promise<JavaInstallation>;

  // Accounts
  getAccounts: () => Promise<Account[]>;
  addOfflineAccount: (username: string) => Promise<Account>;
  loginMicrosoft: () => Promise<Account>;
  addYggdrasilAccount: (params: {
    type: 'elyby' | 'custom';
    serverUrl: string;
    username: string;
    password: string;
  }) => Promise<Account>;
  setActiveAccount: (id: string) => Promise<Account[]>;
  removeAccount: (id: string) => Promise<Account[]>;
  setAccountSkinFromFile: (accountId: string, filePath: string, model: 'default' | 'slim') => Promise<Account>;
  setAccountSkinFromDataUrl: (accountId: string, dataUrl: string, model: 'default' | 'slim') => Promise<Account>;
  setAccountCapeFromFile: (accountId: string, filePath: string) => Promise<Account>;
  fetchAccountSkinByUsername: (accountId: string, source: 'elyby' | 'mojang', targetUsername: string) => Promise<Account>;
  clearAccountSkin: (accountId: string) => Promise<Account>;

  // Instances & MC Core
  getInstances: () => Promise<InstanceConfig[]>;
  createInstance: (params: {
    name: string;
    mcVersion: string;
    loader: LoaderType;
    loaderVersion?: string;
    ramMb?: number;
    jvmArgs?: string;
    nativeExecutablePath?: string;
    nativeArgs?: string;
    rustClientId?: 'horizon' | 'pomme' | 'custom';
    rustRepo?: string;
    iconColor?: string;
    description?: string;
  }) => Promise<InstanceConfig>;
  updateInstance: (id: string, partial: Partial<InstanceConfig>) => Promise<InstanceConfig>;
  deleteInstance: (id: string) => Promise<void>;
  getMcVersions: (includeSnapshots?: boolean) => Promise<McVersionSummary[]>;
  getLoaderVersions: (mcVersion: string, loader: LoaderType) => Promise<string[]>;
  getInstalledContent: (instanceId: string) => Promise<InstalledContentItem[]>;
  toggleInstalledContent: (instanceId: string, itemId: string, enabled: boolean) => Promise<InstalledContentItem[]>;
  removeInstalledContent: (instanceId: string, itemId: string) => Promise<InstalledContentItem[]>;
  resolveMissingDependencies: (instanceId: string) => Promise<InstallResult>;
  launchInstance: (
    instanceId: string,
    options?: { quickPlayServer?: string }
  ) => Promise<{ pid: number; instanceId: string }>;
  killInstance: (instanceId: string) => Promise<void>;
  getRunningInstances: () => Promise<string[]>;
  getInstanceLogs: (instanceId: string) => Promise<GameLogEntry[]>;
  analyzeCrash: (instanceId: string) => Promise<CrashAnalysisResult>;
  runHealthCheck: (instanceId: string) => Promise<HealthReport>;
  applyRepairAction: (instanceId: string, action: RepairAction) => Promise<{ ok: boolean; message: string }>;
  getBisectSession: (instanceId: string) => Promise<BisectSession | null>;
  startBisect: (instanceId: string) => Promise<BisectSession>;
  stepBisect: (instanceId: string, crashed: boolean) => Promise<BisectSession>;
  finishBisectDisableCulprit: (instanceId: string) => Promise<{ message: string }>;
  cancelBisect: (instanceId: string) => Promise<{ message: string }>;
  listSnapshots: (instanceId: string) => Promise<SnapshotSummary[]>;
  createSnapshot: (instanceId: string, label: string, includeWorlds: boolean) => Promise<SnapshotSummary>;
  diffSnapshot: (instanceId: string, snapshotId: string) => Promise<SnapshotDiff>;
  restoreSnapshot: (instanceId: string, snapshotId: string, restoreWorlds: boolean) => Promise<{ message: string }>;
  deleteSnapshot: (instanceId: string, snapshotId: string) => Promise<SnapshotSummary[]>;
  checkBedrockInstalled: () => Promise<{ installed: boolean; version?: string }>;
  launchBedrockEdition: () => Promise<{ ok: boolean; message: string }>;
  fetchRustClientReleases: () => Promise<RustClientRelease[]>;
  installRustClient: (instanceId: string) => Promise<InstanceConfig>;
  migrateInstanceToRust: (instanceId: string, target: 'horizon' | 'pomme') => Promise<RustMigrationResult>;
  cancelTask: (taskId: string) => Promise<void>;

  // Catalog & Import
  searchCatalog: (params: CatalogSearchParams) => Promise<CatalogSearchResult>;
  installCatalogItem: (instanceId: string, item: CatalogItem) => Promise<InstallResult>;
  installModpackAsInstance: (item: CatalogItem) => Promise<InstanceConfig>;
  importModpackFile: (filePath: string) => Promise<InstanceConfig>;

  // Recommendations
  getRecommendations: (targetInstanceId?: string) => Promise<RecommendationsPayload>;
  getInstanceSynergy: (instanceId: string) => Promise<SynergySuggestion[]>;
  installSynergyItem: (instanceId: string, item: SynergySuggestion) => Promise<InstallResult>;

  // Co-op / P2P
  getLanWorlds: () => Promise<LanWorldInfo[]>;
  getCoopStatus: () => Promise<CoopSessionStatus>;
  hostCoopRoom: (params: {
    instanceId: string;
    mcLanPort: number;
    roomName: string;
    preferLan?: boolean;
  }) => Promise<CoopSessionStatus>;
  joinCoopRoom: (params: {
    inviteCode: string;
    instanceId: string;
  }) => Promise<JoinRoomResult>;
  stopCoop: () => Promise<CoopSessionStatus>;

  // Events
  onDownloadProgress: (cb: (progress: DownloadTaskProgress) => void) => () => void;
  onGameLog: (cb: (entry: GameLogEntry) => void) => () => void;
  onGameExit: (cb: (payload: { instanceId: string; code: number | null }) => void) => () => void;
  onCoopStatus: (cb: (status: CoopSessionStatus) => void) => () => void;

  // Cloud World Sync (free GitHub private repo + P2P)
  cloudListLocalWorlds: (instanceId: string) => Promise<{ name: string; dir: string; sizeBytes: number; updatedAt: string }[]>;
  cloudListGitHub: () => Promise<CloudWorldRecord[]>;
  cloudPushWorld: (instanceId: string, worldName: string) => Promise<CloudWorldRecord>;
  cloudPullWorld: (tagName: string, targetInstanceId: string) => Promise<{ worldDir: string; record: CloudWorldRecord }>;
  cloudHasToken: () => Promise<boolean>;
  cloudShareP2P: (instanceId: string, worldName: string) => Promise<{ shareId: string; syncCode: string; tunnelType: string; sizeBytes: number; worldName: string }>;
  cloudStopP2P: (shareId: string) => Promise<void>;
  cloudReceiveP2P: (syncCode: string, targetInstanceId: string) => Promise<{ worldName: string; worldDir: string; sizeBytes: number; sha256: string }>;

  // Tools & Utilities
  toolsGetJvmProfiles: (instanceId: string) => Promise<{
    hardware: { totalRamMb: number; freeRamMb: number; cpuCores: number; maxJavaMajor: number };
    profiles: { id: 'zgc' | 'aikar' | 'lowram'; name: string; ramMb: number; jvmArgs: string; reason: string }[];
  }>;
  toolsDiffInstances: (idA: string, idB: string) => Promise<{
    sameMcVersion: boolean;
    sameLoader: boolean;
    ramDiffMb: number;
    identicalCount: number;
    onlyInA: { name: string; verA?: string; fileA?: string }[];
    onlyInB: { name: string; verB?: string; fileB?: string }[];
    versionDiff: { name: string; verA?: string; verB?: string }[];
  }>;
  toolsSyncDiffMods: (idA: string, idB: string) => Promise<{ copied: number }>;
  toolsReadServers: (instanceId: string) => Promise<{ name: string; ip: string }[]>;
  toolsPingServer: (address: string) => Promise<{ address: string; online: boolean; latencyMs?: number; version?: string; playersOnline?: number; playersMax?: number; motd?: string; error?: string }>;
  toolsCheckModUpdates: (instanceId: string) => Promise<{ oldFileName: string; newFileName: string; newVersionNumber: string; oldSha1: string; newVersionId: string; projectId: string; downloadUrl: string; newSha1?: string }[]>;
  toolsApplyModUpdates: (instanceId: string, candidates: any[]) => Promise<{ updated: number; snapshotId: string }>;
  toolsInspectWorlds: (instanceId: string) => Promise<{ folderName: string; levelName: string; seed: string; gameMode: string; hardcore: boolean; mcVersion: string; spawn: string; sizeBytes: number; lastPlayedIso: string }[]>;
  toolsApplyPreset: (instanceId: string, presetId: 'fps' | 'balanced' | 'cinematic' | 'pvp') => Promise<{ name: string }>;
  toolsListShaders: (instanceId: string) => Promise<{ packs: string[]; active: string }>;
  toolsSetShader: (instanceId: string, shaderName: string) => Promise<void>;
  toolsExportRecipe: (instanceId: string) => Promise<{ code: string; modCount: number }>;
  toolsImportRecipe: (code: string, name?: string) => Promise<{ instance: InstanceConfig; installed: number; skipped: number }>;
  toolsAuditDisk: () => Promise<{ cacheBytes: number; logsBytes: number; crashReportsBytes: number; orphanedCount: number; duplicateGroups: number; totalReclaimableBytes: number }>;
  toolsCleanDisk: () => Promise<{ freedBytes: number }>;
  toolsGetTelemetry: () => Promise<{ instanceId: string; name: string; pid: number; ramMb: number; warns: number; errs: number; uptimeSec: number }[]>;

  // Hardware Profiler, Auto-Optimizer & AI Advisor
  hardwareGetProfile: (forceRefresh?: boolean) => Promise<HardwareProfile>;
  hardwareRecommendShaders: (instanceId?: string) => Promise<{
    hardware: HardwareProfile;
    shaders: ShaderRecommendation[];
    hasShaderEngine: boolean;
    loaderSupportsShaders: boolean;
  }>;
  hardwareAutoOptimize: (instanceId: string, options: HardwareOptimizeOptions) => Promise<HardwareOptimizeResult>;
  aiGetProviderStatus: () => Promise<LlmProviderStatus>;
  aiAsk: (req: AiAdvisorRequest) => Promise<AiAdvisorResponse>;
  aiBuildModpack: (req: AiModpackBuildRequest) => Promise<AiModpackBuildResult>;
  getAnalytics: () => Promise<LauncherAnalyticsSummary>;
}

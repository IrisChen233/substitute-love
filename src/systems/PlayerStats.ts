/**
 * PlayerStats - 玩家数值系统
 * 管理学业值、暴露风险、好感度、行为指数、自我认同等
 */

import { t } from '../i18n/i18n';

export interface Stats {
  academics: number;       // 学业值 0-100
  exposureRisk: number;    // 暴露风险 0-100
  behaviorIndex: number;   // 行为指数 -50~+50
  selfIdentity: number;    // 自我认同 0-100
  affinityShiyu: number;   // 诗韵好感 0-100
  affinityNianan: number;  // 念安好感 0-100
  affinityZhaolu: number;  // 朝露好感 0-100
}

export interface StatChange {
  academics?: number;
  exposureRisk?: number;
  behaviorIndex?: number;
  selfIdentity?: number;
  affinityShiyu?: number;
  affinityNianan?: number;
  affinityZhaolu?: number;
}

const RELATIONSHIP_LEVELS = [
  { min: 0, nameKey: 'relationship.stranger', emoji: '😐' },
  { min: 20, nameKey: 'relationship.acquaintance', emoji: '🤝' },
  { min: 40, nameKey: 'relationship.familiar', emoji: '😊' },
  { min: 60, nameKey: 'relationship.friend', emoji: '💙' },
  { min: 80, nameKey: 'relationship.close', emoji: '💕' },
  { min: 90, nameKey: 'relationship.soulmate', emoji: '💗' },
];

// ★ 好感度阶段上限系统
// 每个阶段有好感度上限，需要通过剧情解锁才能突破
const AFFINITY_CAPS: { phaseKey: string; day: number; cap: number; unlockFlag?: string }[] = [
  { phaseKey: 'phase.survival', day: 5, cap: 30 },           // Day1-5: 好感度上限30
  { phaseKey: 'phase.icebreak', day: 10, cap: 50, unlockFlag: 'phase_icebreak_complete' },  // Day6-10: 上限50
  { phaseKey: 'phase.deepening', day: 20, cap: 75, unlockFlag: 'phase_deepen_complete' },    // Day11-20: 上限75
  { phaseKey: 'phase.decision', day: 30, cap: 100, unlockFlag: 'phase_choice_complete' },   // Day21-30: 上限100
];

export class PlayerStats {
  private stats: Stats;
  private flags: Set<string> = new Set();
  private lockedRoute: string | null = null;
  private currentDay: number = 1;  // ★ 当前天数，用于计算好感度上限
  private frozenStats: Set<keyof Stats> = new Set(); // ★ 冻结的属性（不再变动）

  constructor(initial?: Partial<Stats>) {
    this.stats = {
      academics: initial?.academics ?? 50,
      exposureRisk: initial?.exposureRisk ?? 10,
      behaviorIndex: initial?.behaviorIndex ?? 0,
      selfIdentity: initial?.selfIdentity ?? 30,
      affinityShiyu: initial?.affinityShiyu ?? 10,
      affinityNianan: initial?.affinityNianan ?? 25,
      affinityZhaolu: initial?.affinityZhaolu ?? 5,
    };
  }

  // ★ 设置当前天数（由 Game.ts 调用）
  setCurrentDay(day: number): void {
    this.currentDay = day;
  }

  getCurrentDay(): number {
    return this.currentDay;
  }

  // ★ 获取当前好感度上限
  getAffinityCap(): { cap: number; phase: string; canUnlock: boolean } {
    if (this.currentDay < 1) return { cap: 30, phase: t('phase.survival'), canUnlock: false };
    
    // ★ 【修复】从低到高遍历，找到当前天数所在的阶段
    for (let i = 0; i < AFFINITY_CAPS.length; i++) {
      const phaseInfo = AFFINITY_CAPS[i];
      if (this.currentDay <= phaseInfo.day) {
        // 如果已经解锁了这个阶段的上限，继续往上找
        if (phaseInfo.unlockFlag && this.hasFlag(phaseInfo.unlockFlag)) {
          continue;
        }
        return { 
          cap: phaseInfo.cap, 
          phase: t(phaseInfo.phaseKey),
          canUnlock: !!phaseInfo.unlockFlag
        };
      }
    }
    // 超过30天，返回最高上限
    return { cap: 100, phase: t('phase.decision'), canUnlock: false };
  }

  // ★ 解锁好感度上限
  unlockAffinityCap(phase: string): boolean {
    const phaseInfo = AFFINITY_CAPS.find(p => t(p.phaseKey) === phase);
    if (phaseInfo?.unlockFlag) {
      this.setFlag(phaseInfo.unlockFlag);
      return true;
    }
    return false;
  }

  getStats(): Stats { return { ...this.stats }; }

  getStat(key: keyof Stats): number { return this.stats[key]; }

  // ★ 冻结某个属性（设为指定值后不再变动）
  freezeStat(key: keyof Stats, value?: number): void {
    if (value !== undefined) {
      this.stats[key] = value;
    }
    this.frozenStats.add(key);
  }

  isStatFrozen(key: keyof Stats): boolean {
    return this.frozenStats.has(key);
  }

  applyChanges(changes: StatChange): StatChange {
    const actual: StatChange = {};
    for (const [key, val] of Object.entries(changes)) {
      if (val === undefined || val === 0) continue;
      const k = key as keyof Stats;
      // ★ 冻结的属性不再变动
      if (this.frozenStats.has(k)) continue;
      const prev = this.stats[k];
      this.stats[k] = this.clampStat(k, prev + val);
      const actualChange = this.stats[k] - prev;
      (actual as any)[k] = actualChange;
    }
    return actual;
  }

  // ★ 带好感度上限检查的变化应用（用于好感度变化）
  applyChangesWithAffinityCap(changes: StatChange): { actual: StatChange; cappedNpcs: string[] } {
    const actual: StatChange = {};
    const cappedNpcs: string[] = [];
    const { cap } = this.getAffinityCap();

    for (const [key, val] of Object.entries(changes)) {
      if (val === undefined || val === 0) continue;
      const k = key as keyof Stats;
      // ★ 冻结的属性不再变动
      if (this.frozenStats.has(k)) continue;
      const prev = this.stats[k];
      
      // ★ 好感度属性使用阶段上限
      const isAffinity = k.startsWith('affinity');
      const maxVal = isAffinity ? cap : (k === 'behaviorIndex' ? 50 : 100);
      const minVal = k === 'behaviorIndex' ? -50 : 0;
      
      this.stats[k] = Math.max(minVal, Math.min(maxVal, prev + val));
      const actualChange = this.stats[k] - prev;
      (actual as any)[k] = actualChange;
      
      // ★ 检查是否因为阶段上限而被截断
      if (isAffinity && val > 0 && this.stats[k] >= cap && actualChange < val) {
        const npcId = k.replace('affinity', '').toLowerCase();
        const npcMap: Record<string, string> = {
          'shiyu': 'lin_shiyu',
          'nianan': 'zhou_nianan', 
          'zhaolu': 'shen_zhaolu'
        };
        if (npcMap[npcId]) cappedNpcs.push(npcMap[npcId]);
      }
      
    }
    return { actual, cappedNpcs };
  }

  private clampStat(key: keyof Stats, value: number): number {
    if (key === 'behaviorIndex') return Math.max(-50, Math.min(50, value));
    // ★ 【修复】好感度字段使用阶段上限，而不是固定的100
    if (key.startsWith('affinity')) {
      const { cap } = this.getAffinityCap();
      return Math.max(0, Math.min(cap, value));
    }
    return Math.max(0, Math.min(100, value));
  }

  /**
   * 每日结算
   * ★ 暴露风险不再被动增长，完全由玩家行动决定
   */
  dailySettlement(day: number): string[] {
    const alerts: string[] = [];

    // 行为指数向0回归
    if (this.stats.behaviorIndex > 0) {
      this.stats.behaviorIndex = Math.max(0, this.stats.behaviorIndex - 2);
    } else if (this.stats.behaviorIndex < 0) {
      this.stats.behaviorIndex = Math.min(0, this.stats.behaviorIndex + 2);
    }

    // ★ 暴露风险不再每日被动增长，完全由玩家的行动和选择决定

    // 高暴露风险警告（★ 暴露值冻结后不再提示，真相已公开无需警告）
    if (!this.frozenStats.has('exposureRisk')) {
      if (this.stats.exposureRisk >= 80) {
        alerts.push(t('alerts.exposureDanger', { risk: String(this.stats.exposureRisk) }));
      } else if (this.stats.exposureRisk >= 50) {
        alerts.push(t('alerts.exposureHigh', { risk: String(this.stats.exposureRisk) }));
      }
    }

    return alerts;
  }

  // 检查行为指数阈值（破冰期后）
  checkBehaviorAlert(day: number): string | null {
    if (day <= 5 && this.stats.behaviorIndex < -20) {
      return t('alerts.academicWarning');
    }
    if (day > 5 && this.stats.behaviorIndex > 25) {
      // ★ 暴露值冻结后不再增加
      if (!this.frozenStats.has('exposureRisk')) {
        this.stats.exposureRisk = Math.min(100, this.stats.exposureRisk + 15);
        return t('alerts.behaviorAnomaly');
      }
    }
    return null;
  }

  // 朝露好感度对暴露风险的影响
  getZhaoluRiskModifier(): number {
    const aff = this.stats.affinityZhaolu;
    if (aff >= 71) return -0.5;  // 她保护你
    if (aff >= 51) return -0.3;  // 帮你掩护
    if (aff >= 31) return 0.5;   // 犹豫中
    return 1.0;                   // 最大威胁
  }

  // 获取好感度最高的角色
  getHighestAffinity(): { npcId: string; value: number } {
    const affinities = [
      { npcId: 'lin_shiyu', value: this.stats.affinityShiyu },
      { npcId: 'zhou_nianan', value: this.stats.affinityNianan },
      { npcId: 'shen_zhaolu', value: this.stats.affinityZhaolu },
    ];
    return affinities.sort((a, b) => b.value - a.value)[0];
  }

  // 路线锁定（自动根据好感度）
  lockRoute(): string | null {
    const highest = this.getHighestAffinity();
    if (highest.value >= 40) {
      this.lockedRoute = highest.npcId;
      return highest.npcId;
    }
    return null; // 多线并行
  }

  // 手动锁定路线
  manualLockRoute(npcId: string | null): void {
    this.lockedRoute = npcId;
  }

  // 解锁路线（恢复多线并行）
  unlockRoute(): void {
    this.lockedRoute = null;
  }

  getLockedRoute(): string | null { return this.lockedRoute; }
  
  // 检查是否可以锁定某个角色（第21天起开放）
  canLockRoute(npcId: string): boolean {
    void npcId;
    return this.currentDay > 20;
  }

  getRelationshipLevel(npcId: string): { name: string; emoji: string } {
    const aff = this.getAffinity(npcId);
    for (let i = RELATIONSHIP_LEVELS.length - 1; i >= 0; i--) {
      if (aff >= RELATIONSHIP_LEVELS[i].min) {
        return { name: t(RELATIONSHIP_LEVELS[i].nameKey), emoji: RELATIONSHIP_LEVELS[i].emoji };
      }
    }
    return { name: t(RELATIONSHIP_LEVELS[0].nameKey), emoji: RELATIONSHIP_LEVELS[0].emoji };
  }

  getAffinity(npcId: string): number {
    switch (npcId) {
      case 'lin_shiyu': return this.stats.affinityShiyu;
      case 'zhou_nianan': return this.stats.affinityNianan;
      case 'shen_zhaolu': return this.stats.affinityZhaolu;
      default: return 0;
    }
  }

  setAffinity(npcId: string, value: number): void {
    // ★ 应用阶段好感度上限
    const { cap } = this.getAffinityCap();
    const clamped = Math.max(0, Math.min(cap, value));
    switch (npcId) {
      case 'lin_shiyu': this.stats.affinityShiyu = clamped; break;
      case 'zhou_nianan': this.stats.affinityNianan = clamped; break;
      case 'shen_zhaolu': this.stats.affinityZhaolu = clamped; break;
    }
  }

  // ★ 检查好感度是否达到当前阶段上限
  isAffinityAtCap(npcId: string): boolean {
    const { cap } = this.getAffinityCap();
    return this.getAffinity(npcId) >= cap;
  }

  // Flags 系统
  setFlag(flag: string): void { this.flags.add(flag); }
  hasFlag(flag: string): boolean { return this.flags.has(flag); }
  getFlags(): string[] { return Array.from(this.flags); }

  serialize(): object {
    return {
      stats: this.stats,
      flags: Array.from(this.flags),
      lockedRoute: this.lockedRoute,
      currentDay: this.currentDay,
      frozenStats: Array.from(this.frozenStats),
    };
  }

  deserialize(data: any): void {
    this.stats = { ...this.stats, ...data.stats };
    this.flags = new Set(data.flags || []);
    this.lockedRoute = data.lockedRoute || null;
    this.currentDay = data.currentDay || 1;
    this.frozenStats = new Set((data.frozenStats || []) as (keyof Stats)[]);
  }
}

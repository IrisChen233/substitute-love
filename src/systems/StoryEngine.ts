/**
 * StoryEngine - 叙事引擎
 * 管理剧情事件、选择、结局判定、自由对话融合
 */

import type { PlayerStats } from './PlayerStats';
import mainEventsData from '../../story/main_events.json';
import endingsData from '../../story/endings.json';
import { tData } from '../i18n/i18n';

export interface SceneStep {
  type: 'narration' | 'dialogue' | 'innerMonologue' | 'choice' | 'examCheck' | 'routeLockCheck' | 'endingCheck' | 'coreChoice' | 'ending' | 'sceneTransition' | 'endingBranch' | 'cg' | 'cgStart' | 'cgEnd';
  text?: string;
  speaker?: string;
  npcId?: string;
  expression?: string;
  prompt?: string;
  options?: ChoiceOption[];
  passThreshold?: number;
  statKey?: string;
  passScene?: SceneStep[];
  failScene?: SceneStep[];
  endingId?: string;
  flag?: string;
  effects?: Record<string, number>;
  location?: string;
  condition?: Record<string, any>;
  conditions?: EndingCondition[];
  // CG相关
  image?: string;  // CG图片路径
  caption?: string; // CG说明文字（cgStart时显示）
}

export interface ChoiceOption {
  text: string;
  effects?: Record<string, number>;
  flag?: string;
  condition?: Record<string, any>;
}

export interface FreeDialogueConfig {
  enabled: boolean;
  npcId: string;
  context: string;
  emotionalState: string;
  topicsUnlocked: string[];
  dangerTopics: string[];
  maxTurns: number;
  exitPrompt: string;
  specialPrompt?: string;
  condition?: Record<string, any>;
}

/**
 * NPC 记忆同步配置
 * 用于在剧情事件完成后，自动将相关信息同步到 NPC 的记忆系统中
 * 这样在自由对话时，NPC 能够正确引用剧情中发生的事情
 */
export interface NPCMemorySyncConfig {
  npcId: string;                    // 要同步到哪个 NPC 的记忆
  summary: string;                  // 事件摘要（从 NPC 的视角描述）
  importance: number;               // 重要性 0-1
  emotionalImpact?: string;         // 情感影响
  tags: string[];                   // 标签，用于检索
  condition?: Record<string, any>;  // 可选条件（比如只有选择了某个选项才同步）
}

export interface GameEvent {
  id: string;
  day: number;
  slot: string;
  type: string;
  title: string;
  location?: string;
  condition?: Record<string, any>;
  scene: SceneStep[];
  effects?: Record<string, number>;
  freeDialogue?: FreeDialogueConfig;
  branches?: Record<string, BranchConfig>;
  unlocks?: string[];
  flag?: string;
  npcId?: string;  // ★ 事件关联的主要角色（用于路线锁定）
  npcMemorySync?: NPCMemorySyncConfig[];  // ★ 事件完成后同步到 NPC 记忆
}

export interface BranchConfig {
  scene: SceneStep[];
  effects?: Record<string, number>;
  freeDialogue?: FreeDialogueConfig;
}

export interface EndingCondition {
  id: string;
  name: string;
  condition: Record<string, any>;
  scene?: SceneStep[];
}

type I18nText = string | { zh: string; en: string };

export interface Ending {
  id: string;
  name: I18nText;
  type: string;
  heroine?: string;
  cg?: string;
  title: I18nText;
  description: I18nText;
  scene?: SceneStep[];
  condition?: Record<string, any>;
}

export class StoryEngine {
  private events: GameEvent[];
  private endings: Record<string, Ending>;
  private processedEvents: Set<string> = new Set();
  private currentBranchFlag: string | null = null;

  constructor() {
    this.events = this.resolveEvents(mainEventsData.events as any[]);
    this.endings = endingsData.endings as Record<string, Ending>;
  }

  /** Re-resolve all event text fields when locale changes */
  resolveLocale(): void {
    this.events = this.resolveEvents(mainEventsData.events as any[]);
  }

  private resolveEvents(rawEvents: any[]): GameEvent[] {
    return rawEvents.map(evt => ({
      ...evt,
      title: tData(evt.title),
      scene: evt.scene?.map((s: any) => this.resolveStep(s)) || [],
      freeDialogue: evt.freeDialogue ? this.resolveFreeDialogue(evt.freeDialogue) : undefined,
      branches: evt.branches ? this.resolveBranches(evt.branches) : undefined,
      npcMemorySync: Array.isArray(evt.npcMemorySync)
        ? evt.npcMemorySync.map((s: any) => this.resolveMemorySync(s))
        : undefined,
    }));
  }

  private resolveStep(step: any): SceneStep {
    const resolved: any = { ...step };
    if (step.text !== undefined) resolved.text = tData(step.text);
    if (step.speaker !== undefined) resolved.speaker = tData(step.speaker);
    if (step.caption !== undefined) resolved.caption = tData(step.caption);
    if (step.prompt !== undefined) resolved.prompt = tData(step.prompt);
    if (step.options) {
      resolved.options = step.options.map((opt: any) => ({
        ...opt,
        text: tData(opt.text),
      }));
    }
    if (step.passScene) {
      resolved.passScene = step.passScene.map((s: any) => this.resolveStep(s));
    }
    if (step.failScene) {
      resolved.failScene = step.failScene.map((s: any) => this.resolveStep(s));
    }
    if (step.conditions) {
      resolved.conditions = step.conditions.map((c: any) => ({
        ...c,
        name: c.name ? tData(c.name) : c.name,
        scene: c.scene?.map((s: any) => this.resolveStep(s)),
      }));
    }
    return resolved as SceneStep;
  }

  private resolveFreeDialogue(fd: any): FreeDialogueConfig {
    return {
      ...fd,
      context: tData(fd.context),
      emotionalState: tData(fd.emotionalState),
      exitPrompt: tData(fd.exitPrompt),
      specialPrompt: fd.specialPrompt ? tData(fd.specialPrompt) : undefined,
      topicsUnlocked: fd.topicsUnlocked?.map((t: any) => tData(t)) || [],
      dangerTopics: fd.dangerTopics?.map((t: any) => tData(t)) || [],
    };
  }

  private resolveBranches(branches: any): Record<string, BranchConfig> {
    const result: Record<string, BranchConfig> = {};
    for (const [key, branch] of Object.entries(branches) as [string, any][]) {
      result[key] = {
        ...branch,
        scene: branch.scene?.map((s: any) => this.resolveStep(s)) || [],
        freeDialogue: branch.freeDialogue ? this.resolveFreeDialogue(branch.freeDialogue) : undefined,
      };
    }
    return result;
  }

  private resolveMemorySync(sync: any): NPCMemorySyncConfig {
    return {
      ...sync,
      summary: tData(sync.summary),
      emotionalImpact: sync.emotionalImpact ? tData(sync.emotionalImpact) : undefined,
      tags: sync.tags?.map((t: any) => tData(t)) || [],
    };
  }

  /**
   * 获取当前时段应该触发的剧情事件
   * ★ 路线锁定逻辑：锁定后只显示该角色相关的事件和共通事件
   */
  /**
   * ★ 预览事件（不标记为已处理，用于 TTS 预加载）
   */
  peekEvent(day: number, slot: string, stats: PlayerStats): GameEvent | null {
    const lockedRoute = stats.getLockedRoute();
    for (const event of this.events) {
      const key = event.id || `${event.day}_${event.slot}_${event.type}`;
      if (this.processedEvents.has(key)) continue;
      if (event.day !== day || event.slot !== slot) continue;
      if (lockedRoute && event.npcId && event.npcId !== lockedRoute) continue;
      if (!this.checkCondition(event.condition, stats)) continue;
      return event; // 不 add 到 processedEvents
    }
    return null;
  }

  getEvent(day: number, slot: string, stats: PlayerStats): GameEvent | null {
    const lockedRoute = stats.getLockedRoute();
    
    for (const event of this.events) {
      const key = event.id || `${event.day}_${event.slot}_${event.type}`;
      if (this.processedEvents.has(key)) continue;
      if (event.day !== day || event.slot !== slot) continue;

      // ★ 路线锁定检查
      if (lockedRoute && event.npcId) {
        // 如果锁定了路线，且事件有关联角色
        // 只允许：1) 锁定角色的事件 2) 共通事件（无npcId）
        if (event.npcId !== lockedRoute) {
          // 跳过其他角色的专属事件
          continue;
        }
      }

      // 检查条件
      if (!this.checkCondition(event.condition, stats)) continue;

      this.processedEvents.add(key);
      return event;
    }
    return null;
  }

  /**
   * 检查事件/选项条件
   */
  checkCondition(condition: Record<string, any> | undefined, stats: PlayerStats): boolean {
    if (!condition) return true;

    // 好感度检查
    if (condition.minAffinityShiyu && stats.getStat('affinityShiyu') < condition.minAffinityShiyu) return false;
    if (condition.minAffinityNianan && stats.getStat('affinityNianan') < condition.minAffinityNianan) return false;
    if (condition.minAffinityZhaolu && stats.getStat('affinityZhaolu') < condition.minAffinityZhaolu) return false;

    // 自我值检查
    if (condition.minSelfIdentity && stats.getStat('selfIdentity') < condition.minSelfIdentity) return false;
    if (condition.maxSelfIdentity && stats.getStat('selfIdentity') > condition.maxSelfIdentity) return false;

    // 暴露风险检查
    if (condition.minExposureRisk && stats.getStat('exposureRisk') < condition.minExposureRisk) return false;
    if (condition.maxExposureRisk && stats.getStat('exposureRisk') > condition.maxExposureRisk) return false;

    // Flag 检查（必须拥有某个 flag）
    if (condition.flag && !stats.hasFlag(condition.flag)) return false;
    if (condition.flag2 && !stats.hasFlag(condition.flag2)) return false;

    // ★ 反向 Flag 检查（必须没有某个 flag）
    if (condition.notFlag && stats.hasFlag(condition.notFlag)) return false;
    if (condition.notFlag2 && stats.hasFlag(condition.notFlag2)) return false;

    // ★ anyFlag 检查（拥有列表中任意一个 flag 即可）
    if (condition.anyFlag) {
      const flags = condition.anyFlag as string[];
      if (!flags.some(f => stats.hasFlag(f))) return false;
    }

    // ★ 好感度上限检查
    if (condition.maxAffinityNianan !== undefined && stats.getStat('affinityNianan') > condition.maxAffinityNianan) return false;
    if (condition.maxAffinityShiyu !== undefined && stats.getStat('affinityShiyu') > condition.maxAffinityShiyu) return false;
    if (condition.maxAffinityZhaolu !== undefined && stats.getStat('affinityZhaolu') > condition.maxAffinityZhaolu) return false;

    // ★ 路线锁定检查
    if (condition.lockedRoute && stats.getLockedRoute() !== condition.lockedRoute) return false;

    // ★ 无路线锁定检查（多线并行专用）
    if (condition.noLockedRoute && stats.getLockedRoute()) return false;

    // ★ anyAccepted 检查（至少接受了一个人的告白）
    if (condition.anyAccepted) {
      const flags = stats.getFlags();
      if (!flags.includes('accepted_nianan') && !flags.includes('accepted_shiyu') && !flags.includes('accepted_zhaolu')) {
        return false;
      }
    }

    // ★ 学业值检查
    if (condition.minAcademics && stats.getStat('academics') < condition.minAcademics) return false;

    // Unlock 检查（用于解锁的内容）
    if (condition.unlock && !stats.hasFlag(condition.unlock)) return false;

    return true;
  }

  /**
   * 设置当前分支 flag（用于 branches 处理）
   */
  setCurrentBranchFlag(flag: string | null): void {
    this.currentBranchFlag = flag;
  }

  getCurrentBranchFlag(): string | null {
    return this.currentBranchFlag;
  }

  /**
   * 获取事件的分支场景
   */
  getBranchScene(event: GameEvent, flag: string): BranchConfig | null {
    if (!event.branches || !event.branches[flag]) return null;
    return event.branches[flag];
  }

  /**
   * 判定最终结局（备用逻辑，当 endingBranch 未触发时使用）
   * ★ 已适配"第25天真相必然揭露"机制，不再以暴露值判定结局
   */
  determineEnding(stats: PlayerStats): Ending {
    const s = stats.getStats();
    const route = stats.getLockedRoute();
    const flags = stats.getFlags();

    // ★ 1. 隐藏结局 - 哥哥归来（最高优先级，门槛最高）
    if ((flags.includes('brother_returned') || flags.includes('contacted_brother')) && 
        flags.includes('supported_brother') && 
        s.selfIdentity >= 90) {
      return this.endings['SE_brother'] || this.endings['SE'];
    }

    // ★ 2. 隐藏结局 - 三线交织（多线并行，三人好感均高，高自我认同）
    if (!route &&
        s.affinityNianan >= 50 && s.affinityShiyu >= 50 && s.affinityZhaolu >= 50 &&
        s.selfIdentity >= 70) {
      return this.endings['SE_harem'];
    }

    // ★ 3. True End - 锁定路线 + 接受告白 + 高好感 + 高自我认同
    if (route === 'zhou_nianan' && flags.includes('accepted_nianan') && s.affinityNianan >= 80 && s.selfIdentity >= 50) {
      return this.endings['TE_nianan'];
    }
    if (route === 'lin_shiyu' && flags.includes('accepted_shiyu') && s.affinityShiyu >= 80 && s.selfIdentity >= 50) {
      return this.endings['TE_shiyu'];
    }
    if (route === 'shen_zhaolu' && flags.includes('accepted_zhaolu') && s.affinityZhaolu >= 80 && s.selfIdentity >= 50) {
      return this.endings['TE_zhaolu'];
    }

    // ★ 4. Good End - 锁定路线 + 中等好感 + 自我值不够
    if (route === 'zhou_nianan' && s.affinityNianan >= 60 && s.selfIdentity < 50) {
      return this.endings['GE_nianan'];
    }
    if (route === 'lin_shiyu' && s.affinityShiyu >= 60 && s.selfIdentity < 50) {
      return this.endings['GE_shiyu'];
    }
    if (route === 'shen_zhaolu' && s.affinityZhaolu >= 60 && s.selfIdentity < 50) {
      return this.endings['GE_zhaolu'];
    }

    // ★ 5. Good End - 未做的选择（多线并行，接受了告白但没锁定路线）
    if (!route && s.selfIdentity >= 50 &&
        (flags.includes('accepted_nianan') || flags.includes('accepted_shiyu') || flags.includes('accepted_zhaolu'))) {
      return this.endings['GE_multi'];
    }

    // ★ 6. Bad End - 众叛亲离（三人好感全低，无人求情）
    if (s.affinityNianan < 30 && s.affinityShiyu < 30 && s.affinityZhaolu < 30) {
      return this.endings['BE_isolation'] || this.endings['BE_exposure'];
    }

    // ★ 7. Normal End - 逃避（自我值低，没有面对自己）
    if (s.selfIdentity < 40) {
      return this.endings['NE_escape'];
    }

    // ★ 8. Normal End - 成长（兜底，真相公开后有所成长）
    return this.endings['NE_growth'] || this.endings['NE_truth'] || this.endings['NE'];
  }

  /**
   * 根据 endingBranch 条件判定结局
   */
  determineEndingFromBranch(conditions: EndingCondition[], stats: PlayerStats): EndingCondition | null {
    for (const cond of conditions) {
      if (this.checkCondition(cond.condition, stats)) {
        return cond;
      }
    }
    return null;
  }

  getEnding(id: string): Ending | undefined {
    return this.endings[id];
  }

  getEventById(id: string): GameEvent | undefined {
    return this.events.find(e => e.id === id);
  }

  markEventProcessed(key: string): void {
    this.processedEvents.add(key);
  }

  isEventProcessed(key: string): boolean {
    return this.processedEvents.has(key);
  }

  serialize(): object {
    return { 
      processedEvents: Array.from(this.processedEvents),
      currentBranchFlag: this.currentBranchFlag,
    };
  }

  deserialize(data: any): void {
    this.processedEvents = new Set(data.processedEvents || []);
    this.currentBranchFlag = data.currentBranchFlag || null;
  }
}

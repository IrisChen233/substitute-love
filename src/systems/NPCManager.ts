/**
 * NPCManager - NPC状态管理
 */

import linShiyuData from '../../characters/lin_shiyu.json';
import zhouNiananData from '../../characters/zhou_nianan.json';
import shenZhaoluData from '../../characters/shen_zhaolu.json';
import { tData } from '../i18n/i18n';

type I18nText = string | { zh: string; en: string };

export interface NPCConfig {
  id: string;
  profile: { name: I18nText; age: number; title: I18nText; identity: I18nText; description: I18nText };
  personality: { type: string; core: I18nText; ghost: I18nText; want: I18nText; need: I18nText; the_lie: I18nText; speech_patterns: Record<string, string[]> };
  relationship: { withBrother: I18nText; routeTheme: I18nText; initialAffinity: number; dangerTopics: string[]; socialNetwork?: Record<string, string>; specialMechanic?: string };
  visual: Record<string, string>;
  schedule: Record<string, { location: string; probability: number }>;
  expressions: string[];
}

/**
 * ★ 记录 NPC 与玩家的最近一次互动结果，用于影响第二天出现概率
 */
interface InteractionRecord {
  day: number;           // 互动发生的天数
  valence: number;       // 对话情绪 [-1, 1]
  affinity: number;      // 当时的好感度
  location: string;      // 互动发生的地点
}

export class NPCManager {
  private npcs: Map<string, NPCConfig> = new Map();
  private emotions: Map<string, { valence: number; arousal: number }> = new Map();
  /** ★ 每个NPC最近一次互动记录（影响第二天行为） */
  private lastInteractions: Map<string, InteractionRecord> = new Map();

  constructor() {
    this.registerNPC(linShiyuData as unknown as NPCConfig);
    this.registerNPC(zhouNiananData as unknown as NPCConfig);
    this.registerNPC(shenZhaoluData as unknown as NPCConfig);
  }

  registerNPC(config: NPCConfig): void {
    this.npcs.set(config.id, config);
    this.emotions.set(config.id, { valence: 0, arousal: 0 });
  }

  /**
   * ★ 记录一次对话互动结果（在自由对话结束后调用）
   * 这会影响NPC第二天出现的位置和概率
   */
  recordInteraction(npcId: string, day: number, affinity: number, location: string): void {
    const emotion = this.getEmotion(npcId);
    this.lastInteractions.set(npcId, {
      day,
      valence: emotion.valence,
      affinity,
      location,
    });
  }

  /** ★ 获取NPC的互动记录 */
  getLastInteraction(npcId: string): InteractionRecord | undefined {
    return this.lastInteractions.get(npcId);
  }

  getConfig(npcId: string): NPCConfig | undefined {
    return this.npcs.get(npcId);
  }

  getName(npcId: string): string {
    const name = this.npcs.get(npcId)?.profile.name;
    return name ? tData(name) : '???';
  }

  getAllNPCs(): NPCConfig[] {
    return Array.from(this.npcs.values());
  }

  getEmotion(npcId: string): { valence: number; arousal: number } {
    return this.emotions.get(npcId) || { valence: 0, arousal: 0 };
  }

  updateEmotion(npcId: string, change: { valence: number; arousal: number }): void {
    const current = this.getEmotion(npcId);
    this.emotions.set(npcId, {
      valence: Math.max(-1, Math.min(1, current.valence + change.valence)),
      arousal: Math.max(-1, Math.min(1, current.arousal + change.arousal)),
    });
  }

  // ★ 每个时段开始时确定一次NPC位置，之后不再随机
  private cachedLocations: Map<string, string | null> = new Map();
  private cacheKey: string = '';

  /**
   * 在时段开始时调用，一次性确定所有NPC的位置
   * ★ 现在会根据前一天的对话互动调整出现概率：
   *   - 好感度高 + 对话愉快 → 概率提升（NPC主动来找你）
   *   - 好感度高 + 对话不愉快 → 概率略降（NPC需要冷静）
   *   - 好感度低 → 维持原始概率
   */
  rollNPCLocations(slot: string, isWeekend: boolean, currentDay?: number): void {
    const key = `${slot}_${isWeekend}_${currentDay || 0}`;
    if (this.cacheKey === key) return; // 同时段不重复roll
    this.cacheKey = key;
    this.cachedLocations.clear();

    for (const [npcId, config] of this.npcs) {
      const schedKey = isWeekend ? `weekend_${slot}` : `weekday_${slot}`;
      const entry = config.schedule[schedKey];
      if (!entry) {
        this.cachedLocations.set(npcId, null);
        continue;
      }

      // ★ 计算互动影响的概率修正
      let adjustedProb = entry.probability;
      const interaction = this.lastInteractions.get(npcId);
      if (interaction && currentDay && interaction.day === currentDay - 1) {
        // 昨天有过互动 → 根据情绪和好感度调整
        const affinityFactor = Math.min(interaction.affinity / 100, 1); // 0~1
        const valence = interaction.valence; // -1~1

        if (valence > 0.2 && affinityFactor > 0.3) {
          // 愉快对话 + 有一定好感 → 概率提升 (最多+0.3)
          adjustedProb += 0.15 * affinityFactor + 0.15 * valence;
        } else if (valence < -0.3) {
          // 不愉快对话 → 概率降低（NPC需要空间）
          adjustedProb -= 0.1 * Math.abs(valence);
        }

        // 高好感NPC有基础概率加成（即使没有该时段的schedule也可能出现）
        if (affinityFactor > 0.5) {
          adjustedProb += 0.1 * (affinityFactor - 0.5);
        }

        adjustedProb = Math.max(0.05, Math.min(0.95, adjustedProb));
      }

      if (Math.random() < adjustedProb) {
        this.cachedLocations.set(npcId, entry.location);
      } else {
        this.cachedLocations.set(npcId, null);
      }
    }
  }

  /**
   * 获取NPC当前确定的位置（必须先调用rollNPCLocations）
   */
  getNPCLocation(npcId: string): string | null {
    return this.cachedLocations.get(npcId) ?? null;
  }

  /**
   * 获取某个地点确定在场的NPC
   */
  getNPCsAtLocation(locationId: string): string[] {
    const result: string[] = [];
    for (const [npcId, loc] of this.cachedLocations) {
      if (loc === locationId) result.push(npcId);
    }
    return result;
  }

  /**
   * 获取所有NPC位置（用于行动面板显示）
   */
  getAllNPCLocations(): Map<string, string | null> {
    return new Map(this.cachedLocations);
  }

  serialize(): object {
    return {
      emotions: Object.fromEntries(this.emotions),
      lastInteractions: Object.fromEntries(this.lastInteractions),
    };
  }

  deserialize(data: any): void {
    if (data.emotions) {
      this.emotions = new Map(Object.entries(data.emotions) as [string, { valence: number; arousal: number }][]);
    }
    if (data.lastInteractions) {
      this.lastInteractions = new Map(Object.entries(data.lastInteractions) as [string, InteractionRecord][]);
    }
  }
}

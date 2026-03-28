/**
 * ActionSystem - 行动系统 v2
 * 参考Persona/心跳回忆的设计：每个行动都有明确的取舍
 */

import type { TimeSlot, Phase, Weather } from './TimeSystem';
import type { StatChange } from './PlayerStats';
import { t } from '../i18n/i18n';

export interface Action {
  id: string;
  name: string;
  nameKey?: string;
  icon: string;
  type: 'study' | 'social' | 'mimic' | 'explore' | 'rest';
  category: string;
  categoryKey?: string;
  description: string;
  descKey?: string;
  location?: string;
  effects: StatChange;
  requirements?: {
    minDay?: number;
    maxDay?: number;
    phase?: Phase[];
    weather?: Weather[];
    slots?: TimeSlot[];
    flags?: string[];
  };
  npcHint?: string;
  hintKey?: string;
  isDateAction?: boolean;
  dateMinAffinity?: number;
}

const ALL_ACTIONS: Action[] = [
  // ═══════ 📚 学业行动 ═══════
  { id: 'library_study', name: '图书馆自习', nameKey: 'actions.libraryStudy', icon: '📚', type: 'study', category: '📚 学业', categoryKey: 'actions.catStudy',
    description: '安静地自学复习', descKey: 'actions.libraryStudyDesc', location: 'library',
    effects: { academics: 10, exposureRisk: 3, behaviorIndex: 5 } },

  { id: 'ask_teacher', name: '请教老师', nameKey: 'actions.askTeacher', icon: '👨‍🏫', type: 'study', category: '📚 学业', categoryKey: 'actions.catStudy',
    description: '向老师请教不懂的问题（暴露风险较高）', descKey: 'actions.askTeacherDesc', location: 'classroom',
    effects: { academics: 12, exposureRisk: 6, behaviorIndex: 8 },
    requirements: { slots: ['afternoon'] } },

  { id: 'night_study', name: '晚自习加练', nameKey: 'actions.nightStudy', icon: '🌙', type: 'study', category: '📚 学业', categoryKey: 'actions.catStudy',
    description: '放学后留校苦读（高效但很不像周承远）', descKey: 'actions.nightStudyDesc',
    effects: { academics: 18, exposureRisk: 10, behaviorIndex: 12 },
    requirements: { slots: ['evening'] } },

  { id: 'efficient_study', name: '高效学习', nameKey: 'actions.efficientStudy', icon: '⚡', type: 'mimic', category: '🎭 伪装', categoryKey: 'actions.catMimic',
    description: '像周承远那样高效学习不加班', descKey: 'actions.efficientStudyDesc',
    effects: { academics: 6, exposureRisk: -2, selfIdentity: -1 },
    npcHint: '最安全的学习方式', hintKey: 'actions.efficientStudyHint' },

  // ═══════ 💬 社交行动 ═══════
  { id: 'lunch_date', name: '午间约会', nameKey: 'actions.lunchDate', icon: '💕', type: 'social', category: '💬 社交', categoryKey: 'actions.catSocial',
    description: '午休时邀请好感≥20的人到咖啡店', descKey: 'actions.lunchDateDesc',
    effects: { exposureRisk: 4, selfIdentity: 3, behaviorIndex: -5 },
    requirements: { slots: ['afternoon'] },
    isDateAction: true, dateMinAffinity: 20 },

  { id: 'deep_talk', name: '放学长谈', nameKey: 'actions.deepTalk', icon: '🌙', type: 'social', category: '💬 社交', categoryKey: 'actions.catSocial',
    description: '放学后邀请好感≥30的人在天台深聊', descKey: 'actions.deepTalkDesc',
    effects: { exposureRisk: 5, selfIdentity: 5, behaviorIndex: -8 },
    requirements: { slots: ['evening'] },
    isDateAction: true, dateMinAffinity: 30 },

  { id: 'walk_together', name: '放学同行', nameKey: 'actions.walkTogether', icon: '🚶', type: 'social', category: '💬 社交', categoryKey: 'actions.catSocial',
    description: '和某人一起走回去', descKey: 'actions.walkTogetherDesc', location: 'schoolpath',
    effects: { exposureRisk: 2, selfIdentity: 1, behaviorIndex: -3 },
    requirements: { slots: ['evening'] } },

  // ═══════ 📍 探索行动（去特定地点碰碰运气）═══════
  { id: 'visit_library', name: '去图书馆', nameKey: 'actions.visitLibrary', icon: '📖', type: 'explore', category: '📍 探索', categoryKey: 'actions.catExplore',
    description: '去图书馆看看', descKey: 'actions.visitLibraryDesc', location: 'library',
    effects: { academics: 3 } },

  { id: 'visit_newsroom', name: '去新闻部', nameKey: 'actions.visitNewsroom', icon: '📰', type: 'explore', category: '📍 探索', categoryKey: 'actions.catExplore',
    description: '去新闻部看看', descKey: 'actions.visitNewsroomDesc', location: 'newsroom',
    effects: { exposureRisk: 4 },
    requirements: { flags: ['met_shen_zhaolu'] } },

  { id: 'visit_riverside', name: '去河边', nameKey: 'actions.visitRiverside', icon: '🌊', type: 'explore', category: '📍 探索', categoryKey: 'actions.catExplore',
    description: '河边散步思考', descKey: 'actions.visitRiversideDesc', location: 'riverside',
    effects: { selfIdentity: 3, exposureRisk: -1 },
    requirements: { flags: ['met_zhou_nianan'] } },

  { id: 'visit_cafe', name: '去咖啡店', nameKey: 'actions.visitCafe', icon: '☕', type: 'explore', category: '📍 探索', categoryKey: 'actions.catExplore',
    description: '去学校附近的咖啡店', descKey: 'actions.visitCafeDesc', location: 'cafe',
    effects: { selfIdentity: 1 } },

  // ═══════ 🎭 伪装行动（降低暴露但压抑自我）═══════
  { id: 'rooftop_alone', name: '天台独处', nameKey: 'actions.rooftopAlone', icon: '🌅', type: 'mimic', category: '🎭 伪装', categoryKey: 'actions.catMimic',
    description: '像周承远那样在天台看书', descKey: 'actions.rooftopAloneDesc', location: 'rooftop',
    effects: { academics: 2, exposureRisk: -5, selfIdentity: -2 },
    npcHint: '周承远的标配行为', hintKey: 'actions.rooftopAloneHint' },

  { id: 'sports_slack', name: '体育课摸鱼', nameKey: 'actions.sportsSlack', icon: '⚽', type: 'mimic', category: '🎭 伪装', categoryKey: 'actions.catMimic',
    description: '午休前的体育课偷懒', descKey: 'actions.sportsSlackDesc',
    effects: { exposureRisk: -3, selfIdentity: -1 },
    requirements: { slots: ['afternoon'] },
    npcHint: '周承远从不认真运动', hintKey: 'actions.sportsSlackHint' },

  { id: 'act_cold', name: '刻意冷淡', nameKey: 'actions.actCold', icon: '❄️', type: 'mimic', category: '🎭 伪装', categoryKey: 'actions.catMimic',
    description: '一整个时段都装作冷漠疏离', descKey: 'actions.actColdDesc',
    effects: { exposureRisk: -6, selfIdentity: -3 },
    npcHint: '很像周承远，但你会讨厌自己', hintKey: 'actions.actColdHint' },

  // ═══════ 🏠 休息 ═══════
  { id: 'go_home', name: '回宿舍', nameKey: 'actions.goHome', icon: '🏠', type: 'rest', category: '🏠 休息', categoryKey: 'actions.catRest',
    description: '回宿舍做回自己', descKey: 'actions.goHomeDesc',
    effects: { selfIdentity: 2 },
    requirements: { slots: ['evening'] } },
];

export class ActionSystem {
  getAvailableActions(
    day: number, slot: TimeSlot, phase: Phase, weather: Weather,
    hasFlag?: (flag: string) => boolean
  ): Action[] {
    const truthRevealed = hasFlag?.('truth_revealed') ?? false;

    return ALL_ACTIONS.filter(action => {
      // ★ 真相揭露后：只保留探索和休息类行动
      // 学业、社交约会、伪装都不再可用（身份已公开，不需要伪装，也不在正常上课）
      if (truthRevealed) {
        if (action.type !== 'explore' && action.type !== 'rest') return false;
      }

      const req = action.requirements;
      if (!req) return true;
      if (req.slots && !req.slots.includes(slot)) return false;
      if (req.minDay && day < req.minDay) return false;
      if (req.maxDay && day > req.maxDay) return false;
      if (req.phase && !req.phase.includes(phase)) return false;
      if (req.weather && !req.weather.includes(weather)) return false;
      // ★ 检查 flag 条件（如遇到过某个 NPC）
      if (req.flags && hasFlag) {
        if (!req.flags.every(f => hasFlag(f))) return false;
      }
      return true;
    });
  }

  getAction(id: string): Action | undefined {
    return ALL_ACTIONS.find(a => a.id === id);
  }

  getLocalizedAction(action: Action): { name: string; description: string; category: string; npcHint?: string } {
    return {
      name: action.nameKey ? t(action.nameKey) : action.name,
      description: action.descKey ? t(action.descKey) : action.description,
      category: action.categoryKey ? t(action.categoryKey) : action.category,
      npcHint: action.hintKey ? t(action.hintKey) : action.npcHint,
    };
  }

  adjustEffects(action: Action, day: number): StatChange {
    const effects = { ...action.effects };
    // 破冰期后学习更危险（周承远从不用功）
    if (day > 5 && action.type === 'study') {
      effects.exposureRisk = (effects.exposureRisk || 0) + 4;
    }
    return effects;
  }
}

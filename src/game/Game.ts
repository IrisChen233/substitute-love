/**
 * Game.ts - 《替身恋人》主游戏类
 * 日程模拟型视觉小说
 */

import { TimeSystem } from '../systems/TimeSystem';
import { PlayerStats } from '../systems/PlayerStats';
import { ActionSystem, type Action } from '../systems/ActionSystem';
import { StoryEngine, type SceneStep, type ChoiceOption, type GameEvent, type FreeDialogueConfig, type EndingCondition } from '../systems/StoryEngine';
import { NPCManager } from '../systems/NPCManager';
import { SaveManager } from '../systems/SaveManager';
import { LLMClient, type AISuggestion } from '../services/LLMClient';
import { npcMemoryService, type NPCMemoryService } from '../services/NPCMemoryService';
import { ttsService, TTSService } from '../services/TTSService';
import { bgmService, BGMService, type BGMType } from '../services/BGMService';
import { t, tData, translateDOM, setLocale, getLocale, isEnglish, type Locale } from '../i18n/i18n';
import gameConfig from '../../story/game_config.json';

export class Game {
  private time: TimeSystem;
  private stats: PlayerStats;
  private actions: ActionSystem;
  private story: StoryEngine;
  private npcManager: NPCManager;
  private saveManager: SaveManager;
  private llmClient: LLMClient;
  private npcMemory: typeof npcMemoryService; // ★ NPC 三层记忆系统
  private tts: TTSService; // ★ TTS 语音服务
  private bgm: BGMService; // ★ 背景音乐服务

  // UI Elements
  private bgEl!: HTMLElement;
  private dialogueBox!: HTMLElement;
  private dialogueName!: HTMLElement;
  private dialogueText!: HTMLElement;
  private dialogueIndicator!: HTMLElement;
  private choicePanel!: HTMLElement;
  private actionPanel!: HTMLElement;
  private characterLayer!: HTMLElement;
  private characterSprite!: HTMLImageElement;
  private statusPanel!: HTMLElement;
  private timeDisplay!: HTMLElement;
  private inputArea!: HTMLElement;
  private chatInput!: HTMLInputElement;
  private transitionOverlay!: HTMLElement;
  private titleScreen!: HTMLElement;
  private endingScreen!: HTMLElement;
  private aiSuggestionsPanel!: HTMLElement;
  private aiSuggestionsList!: HTMLElement;
  


  private isTyping = false;
  private clickResolver: (() => void) | null = null;
  private currentNpcId: string | null = null;
  private currentLocationId: string = 'classroom';
  private gameStarted = false;
  private lastSelectedOptionIndex: number = -1; // ★ 记录最后选择的选项索引（用于 selectedOption 条件）
  private isCGActive = false; // ★ 标记CG是否正在显示，CG模式下不显示角色立绘
  
  // ★ 记录最近的剧情对话历史（用于自由对话上下文）
  // 附带 npcId 标记每条对话涉及的 NPC，用于后续筛选
  private recentSceneDialogues: Array<{speaker: string, text: string, npcId?: string}> = [];
  
  // ★ 完整的历史记录（用于历史回顾功能）
  private fullDialogueHistory: Array<{
    type: 'narration' | 'dialogue' | 'innerMonologue' | 'choice';
    speaker?: string;
    text: string;
    day: number;
    slot: string;
    timestamp: number;
  }> = [];

  constructor() {
    this.time = new TimeSystem();
    this.stats = new PlayerStats(gameConfig.initialStats as any);
    this.actions = new ActionSystem();
    this.story = new StoryEngine();
    this.npcManager = new NPCManager();
    this.saveManager = new SaveManager();
    this.llmClient = new LLMClient();
    this.npcMemory = npcMemoryService; // ★ 使用单例
    this.tts = ttsService; // ★ TTS 语音服务
    this.bgm = bgmService; // ★ 背景音乐服务
  }

  async init(): Promise<void> {
    this.bindElements();
    this.bindEvents();
    this.bindLanguageSwitch();
    translateDOM(); // 初始化时翻译 HTML 中 data-i18n 元素
    this.showTitleScreen();
  }

  /**
   * 同步所有语言切换按钮的 active 状态
   * 确保当前语言对应的按钮始终显示为选中（粉色）
   * ★ 使用显式 remove + add 而非 toggle，避免 toggle(name, force) 行为异常
   */
  private syncLangButtonStates(): void {
    const locale = getLocale();
    document.querySelectorAll('.lang-btn').forEach(btn => {
      btn.classList.remove('active');
    });
    document.querySelectorAll(`.lang-btn[data-lang="${locale}"]`).forEach(btn => {
      btn.classList.add('active');
    });
  }

  /** 绑定语言切换按钮事件 */
  private bindLanguageSwitch(): void {
    const switchLanguage = (locale: Locale) => {
      setLocale(locale);
      translateDOM();
      // 更新按钮激活状态
      this.syncLangButtonStates();
      // 刷新动态 UI
      if (this.gameStarted) {
        this.updateTimeUI();
        this.updateStatsUI();
      }
    };
    // 标题画面语言切换
    document.querySelectorAll('#title-lang-switch .lang-btn, #settings-lang-switch .lang-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const lang = (btn as HTMLElement).dataset.lang as Locale;
        if (lang) switchLanguage(lang);
      });
    });
    // 初始化按钮状态
    this.syncLangButtonStates();
  }

  private bindElements(): void {
    this.bgEl = document.getElementById('game-background')!;
    this.dialogueBox = document.getElementById('dialogue-box')!;
    this.dialogueName = document.getElementById('dialogue-name')!;
    this.dialogueText = document.getElementById('dialogue-text')!;
    this.dialogueIndicator = document.getElementById('dialogue-indicator')!;
    this.choicePanel = document.getElementById('choice-panel')!;
    this.actionPanel = document.getElementById('action-panel')!;
    this.characterLayer = document.getElementById('character-layer')!;
    this.characterSprite = document.getElementById('character-sprite') as HTMLImageElement;
    this.statusPanel = document.getElementById('status-panel')!;
    this.timeDisplay = document.getElementById('time-display')!;
    this.inputArea = document.getElementById('input-area')!;
    this.chatInput = document.getElementById('chat-input') as HTMLInputElement;
    this.transitionOverlay = document.getElementById('transition-overlay')!;
    this.titleScreen = document.getElementById('title-screen')!;
    this.endingScreen = document.getElementById('ending-screen')!;
    this.aiSuggestionsPanel = document.getElementById('ai-suggestions')!;
    this.aiSuggestionsList = document.getElementById('ai-suggestions-list')!;
  }

  private bindEvents(): void {
    this.dialogueBox.addEventListener('click', () => {
      if (this.clickResolver && !this.isTyping) {
        // ★ 【修复】点击推进对话时，立即停止当前 TTS 语音
        this.tts.stop();
        this.clickResolver();
        this.clickResolver = null;
      }
    });

    document.getElementById('btn-new-game')?.addEventListener('click', () => this.startNewGame());
    document.getElementById('btn-continue')?.addEventListener('click', () => this.continueGame());
    document.getElementById('btn-saveload')?.addEventListener('click', () => this.showSaveLoadPanel());
    document.getElementById('close-saveload')?.addEventListener('click', () => this.hideSaveLoadPanel());
    document.getElementById('btn-send')?.addEventListener('click', () => this.handleChat());
    this.chatInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.handleChat(); });

    // 游玩指南
    document.getElementById('btn-guide')?.addEventListener('click', () => {
      document.getElementById('guide-panel')?.classList.toggle('hidden');
    });
    document.getElementById('close-guide')?.addEventListener('click', () => {
      document.getElementById('guide-panel')?.classList.add('hidden');
    });

    // 历史回顾
    document.getElementById('btn-history')?.addEventListener('click', () => {
      this.showHistoryPanel();
    });
    document.getElementById('close-history')?.addEventListener('click', () => {
      document.getElementById('history-panel')?.classList.add('hidden');
    });

    // ★ 记忆相册
    document.getElementById('btn-album')?.addEventListener('click', () => {
      this.showAlbumPanel();
    });
    document.getElementById('close-album')?.addEventListener('click', () => {
      document.getElementById('album-panel')?.classList.add('hidden');
    });
    document.getElementById('close-memory-detail')?.addEventListener('click', () => {
      document.getElementById('memory-detail-panel')?.classList.add('hidden');
    });
    // 相册标签切换 — 使用 closest 确保点击按钮内任意位置都能正确获取 data-npc
    document.querySelectorAll('.album-tab').forEach(tab => {
      tab.addEventListener('click', (e) => {
        const el = (e.target as HTMLElement).closest('.album-tab') as HTMLElement | null;
        const npcId = el?.dataset.npc;
        if (npcId) this.switchAlbumNpc(npcId);
      });
    });
    // 相册内容类型切换（回忆/心声）
    document.querySelectorAll('.album-type-tab').forEach(tab => {
      tab.addEventListener('click', (e) => {
        const el = (e.target as HTMLElement).closest('.album-type-tab') as HTMLElement | null;
        const type = el?.dataset.type;
        if (type) this.switchAlbumType(type);
      });
    });

    // GM 控制台
    document.getElementById('btn-gm')?.addEventListener('click', () => {
      const panel = document.getElementById('gm-panel');
      if (panel) {
        const isHidden = panel.classList.contains('hidden');
        panel.classList.toggle('hidden');
        if (isHidden) this.syncGMPanel();
      }
    });
    document.getElementById('close-gm')?.addEventListener('click', () => {
      document.getElementById('gm-panel')?.classList.add('hidden');
    });
    this.initGMPanel();

    // AI建议按钮
    document.getElementById('btn-ai-suggest')?.addEventListener('click', () => this.showAISuggestions());
    document.getElementById('close-suggestions')?.addEventListener('click', () => this.hideAISuggestions());

    // LLM设置面板
    document.getElementById('btn-settings')?.addEventListener('click', () => {
      const panel = document.getElementById('settings-panel');
      if (panel) {
        const isHidden = panel.classList.contains('hidden');
        panel.classList.toggle('hidden');
        // 打开面板时回显已保存的配置
        if (isHidden) {
          const config = this.llmClient.getConfig();
          const providerSelect = document.getElementById('llm-provider') as HTMLSelectElement;
          const apiKeyInput = document.getElementById('llm-api-key') as HTMLInputElement;
          const modelInput = document.getElementById('llm-model') as HTMLInputElement;
          if (providerSelect) providerSelect.value = config.provider || 'none';
          if (apiKeyInput) apiKeyInput.value = config.apiKey || '';
          if (modelInput) modelInput.value = config.model || '';
          this.updateLLMStatus();
          // ★ 同步语言按钮 active 状态，确保当前语言按钮高亮
          this.syncLangButtonStates();
        }
      }
    });
    document.querySelector('#settings-panel .panel-close')?.addEventListener('click', () => {
      document.getElementById('settings-panel')?.classList.add('hidden');
    });
    document.getElementById('btn-save-llm')?.addEventListener('click', () => {
      const provider = (document.getElementById('llm-provider') as HTMLSelectElement).value;
      const apiKey = (document.getElementById('llm-api-key') as HTMLInputElement).value;
      const model = (document.getElementById('llm-model') as HTMLInputElement).value;
      this.llmClient.saveConfig({ provider, apiKey, model });
      this.showNotification(t('ui.configSaved'));
      this.updateLLMStatus();
    });

    // ★ LLM 测试连接按钮
    document.getElementById('btn-test-llm')?.addEventListener('click', () => this.testLLMConnection());

    // ★ TTS 语音设置（支持 ElevenLabs 和 Google）
    const ttsProviderSelect = document.getElementById('tts-provider') as HTMLSelectElement;
    const ttsElevenLabsKeyInput = document.getElementById('tts-elevenlabs-key') as HTMLInputElement;
    const ttsGoogleKeyInput = document.getElementById('tts-google-key') as HTMLInputElement;
    const ttsEnabledCheckbox = document.getElementById('tts-enabled') as HTMLInputElement;
    const ttsVolumeSlider = document.getElementById('tts-volume') as HTMLInputElement;
    const ttsVolumeValue = document.getElementById('tts-volume-value');
    const ttsStatus = document.getElementById('tts-status');
    const btnTestTts = document.getElementById('btn-test-tts');

    // 初始化 TTS 设置显示
    // MiniMax 配置
    const ttsMiniMaxKeyInput = document.getElementById('tts-minimax-key') as HTMLInputElement;
    // 火山引擎配置
    const ttsVolcanoAppIdInput = document.getElementById('tts-volcano-appid') as HTMLInputElement;
    const ttsVolcanoTokenInput = document.getElementById('tts-volcano-token') as HTMLInputElement;

    // 切换提供商时显示对应的配置区域
    const showProviderConfig = (provider: string) => {
      document.querySelectorAll('.tts-provider-config').forEach(el => {
        (el as HTMLElement).style.display = 'none';
      });
      const activeConfig = document.querySelector(`.tts-provider-config[data-provider="${provider}"]`);
      if (activeConfig) {
        (activeConfig as HTMLElement).style.display = 'block';
      }
    };

    if (ttsProviderSelect) {
      const currentProvider = this.tts.getProvider();
      ttsProviderSelect.value = currentProvider;
      showProviderConfig(currentProvider);  // 初始化时显示当前提供商的配置
      
      ttsProviderSelect.addEventListener('change', () => {
        const newProvider = ttsProviderSelect.value as 'minimax' | 'volcano' | 'elevenlabs' | 'google';
        this.tts.setProvider(newProvider);
        showProviderConfig(newProvider);
        this.updateTTSStatus();
      });
    }
    // MiniMax 配置绑定（change + input 双保险，避免输入后直接点测试导致 key 未保存）
    if (ttsMiniMaxKeyInput) {
      ttsMiniMaxKeyInput.value = this.tts.getMiniMaxApiKey();
      const saveMiniMaxKey = () => {
        this.tts.setMiniMaxApiKey(ttsMiniMaxKeyInput.value.trim());
        this.updateTTSStatus();
      };
      ttsMiniMaxKeyInput.addEventListener('change', saveMiniMaxKey);
      ttsMiniMaxKeyInput.addEventListener('input', saveMiniMaxKey);
    }
    // 火山引擎配置绑定
    if (ttsVolcanoAppIdInput) {
      ttsVolcanoAppIdInput.value = this.tts.getVolcanoAppId();
      ttsVolcanoAppIdInput.addEventListener('change', () => {
        this.tts.setVolcanoAppId(ttsVolcanoAppIdInput.value);
        this.updateTTSStatus();
      });
    }
    if (ttsVolcanoTokenInput) {
      ttsVolcanoTokenInput.value = this.tts.getVolcanoAccessToken();
      ttsVolcanoTokenInput.addEventListener('change', () => {
        this.tts.setVolcanoAccessToken(ttsVolcanoTokenInput.value);
        this.updateTTSStatus();
      });
    }
    if (ttsElevenLabsKeyInput) {
      ttsElevenLabsKeyInput.value = this.tts.getElevenLabsApiKey();
      ttsElevenLabsKeyInput.addEventListener('change', () => {
        this.tts.setElevenLabsApiKey(ttsElevenLabsKeyInput.value);
        this.updateTTSStatus();
      });
    }
    if (ttsGoogleKeyInput) {
      ttsGoogleKeyInput.value = this.tts.getGoogleApiKey();
      ttsGoogleKeyInput.addEventListener('change', () => {
        this.tts.setGoogleApiKey(ttsGoogleKeyInput.value);
        this.updateTTSStatus();
      });
    }
    if (ttsEnabledCheckbox) {
      ttsEnabledCheckbox.checked = this.tts.isEnabled();
      ttsEnabledCheckbox.addEventListener('change', () => {
        const status = this.tts.getStatus();
        if (ttsEnabledCheckbox.checked && !status.hasApiKey) {
          this.showNotification(t('settings.ttsNeedConfig'));
          ttsEnabledCheckbox.checked = false;
          return;
        }
        this.tts.setEnabled(ttsEnabledCheckbox.checked);
      });
    }
    if (ttsVolumeSlider && ttsVolumeValue) {
      ttsVolumeSlider.value = String(this.tts.getVolume() * 100);
      ttsVolumeValue.textContent = `${Math.round(this.tts.getVolume() * 100)}%`;
      ttsVolumeSlider.addEventListener('input', () => {
        const volume = parseInt(ttsVolumeSlider.value) / 100;
        this.tts.setVolume(volume);
        ttsVolumeValue.textContent = `${ttsVolumeSlider.value}%`;
      });
    }
    if (btnTestTts) {
      btnTestTts.addEventListener('click', () => this.testTTS());
    }

    // ★ 预生成语音按钮
    const btnGenerateTts = document.getElementById('btn-generate-tts');
    if (btnGenerateTts) {
      btnGenerateTts.addEventListener('click', () => this.generateAllTTS());
    }

    // 更新 TTS 状态显示
    this.updateTTSStatus();

    // ★ BGM 背景音乐设置
    const bgmEnabledCheckbox = document.getElementById('bgm-enabled') as HTMLInputElement;
    const bgmVolumeSlider = document.getElementById('bgm-volume') as HTMLInputElement;
    const bgmVolumeValue = document.getElementById('bgm-volume-value');

    if (bgmEnabledCheckbox) {
      bgmEnabledCheckbox.checked = this.bgm.isEnabled();
      bgmEnabledCheckbox.addEventListener('change', () => {
        this.bgm.setEnabled(bgmEnabledCheckbox.checked);
        if (bgmEnabledCheckbox.checked) {
          this.bgm.play('calm'); // 重新播放
        }
      });
    }
    if (bgmVolumeSlider && bgmVolumeValue) {
      bgmVolumeSlider.value = String(this.bgm.getVolume() * 100);
      bgmVolumeValue.textContent = `${Math.round(this.bgm.getVolume() * 100)}%`;
      bgmVolumeSlider.addEventListener('input', () => {
        const volume = parseInt(bgmVolumeSlider.value) / 100;
        this.bgm.setVolume(volume);
        bgmVolumeValue.textContent = `${bgmVolumeSlider.value}%`;
      });
    }

    // ★ 路线锁定面板
    document.getElementById('btn-route')?.addEventListener('click', () => {
      this.showRoutePanel();
    });
    document.getElementById('close-route')?.addEventListener('click', () => {
      document.getElementById('route-panel')?.classList.add('hidden');
    });
    document.getElementById('btn-unlock-route')?.addEventListener('click', () => {
      this.unlockRoute();
    });
  }

  // ===================== 标题画面 =====================

  private async showTitleScreen(): Promise<void> {
    // ★ 【修复】检查是否有待加载的存档（游戏内读档 reload 后）
    const pendingSlot = localStorage.getItem('_pendingLoadSlot');
    if (pendingSlot !== null) {
      localStorage.removeItem('_pendingLoadSlot');
      const slotNum = parseInt(pendingSlot);
      let data: object | null = null;
      if (slotNum === 0) {
        data = await this.saveManager.loadAutoSaveAsync();
      } else {
        data = this.saveManager.loadFromSlot(slotNum);
      }
      if (data) {
        this.deserializeAll(data);
        this.titleScreen.classList.add('hidden');
        this.gameStarted = true;
        this.showGameUI();
        this.updateAllUI();
        console.log(`[Load] ★ 自动加载存档 ${slotNum === 0 ? '自动存档' : '档位 ' + slotNum}`);
        await this.gameLoop();
        return;
      }
    }

    this.titleScreen.classList.remove('hidden');
    this.hideGameUI();
    this.hideSaveLoadPanel(); // 确保存档面板关闭
    
    // ★ 播放标题画面背景音乐
    this.bgm.play('calm');
    
    const continueBtn = document.getElementById('btn-continue') as HTMLButtonElement;
    if (continueBtn) {
      // ★ 使用异步方法检查存档（会检查 IndexedDB）
      const hasSave = await this.saveManager.hasSaveAsync();
      continueBtn.disabled = !hasSave;
      // 确保 disabled 属性被正确设置/移除
      if (hasSave) {
        continueBtn.removeAttribute('disabled');
      } else {
        continueBtn.setAttribute('disabled', 'disabled');
      }
      console.log('继续游戏按钮状态:', hasSave ? '可用' : '禁用');
    }
  }

  private async startNewGame(): Promise<void> {
    // 确保关闭存档面板（如果打开的话）
    this.hideSaveLoadPanel();
    this.titleScreen.classList.add('hidden');
    this.gameStarted = true;
    this.showGameUI();
    await this.gameLoop();
  }

  private async continueGame(): Promise<void> {
    // 如果只有自动存档，直接加载
    const slots = this.saveManager.getAllSlotInfo();
    const hasManualSave = slots.some(s => s.exists);
    
    if (!hasManualSave) {
      // 只有自动存档时直接加载（使用异步方法）
      const data = await this.saveManager.loadAutoSaveAsync();
      if (data) {
        this.deserializeAll(data);
        this.titleScreen.classList.add('hidden');
        this.gameStarted = true;
        this.showGameUI();
        this.updateAllUI();
        await this.gameLoop();
      }
    } else {
      // 有手动存档时打开读档面板
      this.showTitleLoadPanel();
    }
  }

  /** 标题画面的读档面板 */
  private showTitleLoadPanel(): void {
    const panel = document.getElementById('saveload-panel');
    const title = document.getElementById('saveload-title');
    const slotsContainer = document.getElementById('saveload-slots');
    if (!panel || !title || !slotsContainer) return;

    title.textContent = t('ui.selectSaveToLoad');
    panel.classList.remove('hidden');
    panel.setAttribute('data-mode', 'title-load');

    const slots = this.saveManager.getAllSlotInfo();
    const autoSave = this.saveManager.getAutoSaveInfo();

    let html = '';

    // 自动存档
    if (autoSave) {
      html += `
        <div class="save-slot save-slot-auto" data-slot="0">
          <div class="save-slot-header">
            <span class="save-slot-name">${t('save.autoSave')}</span>
            <span class="save-slot-time">${autoSave.savedAt}</span>
          </div>
          <div class="save-slot-info">${autoSave.playtime}</div>
        </div>
      `;
    }

    for (const slot of slots) {
      if (slot.exists) {
        html += `
          <div class="save-slot save-slot-filled" data-slot="${slot.slot}">
            <div class="save-slot-header">
              <span class="save-slot-name">${t('save.slotName', { slot: String(slot.slot) })}</span>
              <span class="save-slot-time">${slot.savedAt}</span>
            </div>
            <div class="save-slot-info">${slot.playtime}</div>
          </div>
        `;
      }
    }

    if (!html) {
      html = `<div class="save-slot-empty-msg">${t('ui.noAvailableSaves')}</div>`;
    }

    slotsContainer.innerHTML = html;

    // 绑定点击
    slotsContainer.querySelectorAll('.save-slot').forEach(el => {
      el.addEventListener('click', async () => {
        const slotNum = parseInt(el.getAttribute('data-slot') || '-1');
        let data: object | null = null;
        if (slotNum === 0) {
          data = this.saveManager.loadAutoSave();
        } else if (slotNum > 0) {
          data = this.saveManager.loadFromSlot(slotNum);
        }
        if (data) {
          this.deserializeAll(data);
          this.hideSaveLoadPanel();
          this.titleScreen.classList.add('hidden');
          this.gameStarted = true;
          this.showGameUI();
          this.updateAllUI();
          await this.gameLoop();
        }
      });
    });
  }

  // ===================== 主游戏循环 =====================

  private async gameLoop(): Promise<void> {
    // ★ 游戏启动时预加载当前事件的 TTS
    this.preloadCurrentEventTTS();

    while (!this.time.isGameOver()) {
      const state = this.time.getState();

      // ★ 同步当前天数到 PlayerStats（用于好感度阶段上限）
      this.stats.setCurrentDay(state.day);

      // ★ 真相揭露后：暴露值锁定为100，不再触发 BE 结局
      // （真相已公开，暴露值失去意义，后续走剧情结局）
      if (this.stats.hasFlag('truth_revealed') && !this.stats.isStatFrozen('exposureRisk')) {
        this.stats.freezeStat('exposureRisk', 100);
      }

      // 检查暴露风险（★ 真相揭露后不再触发暴露结局）
      if (!this.stats.hasFlag('truth_revealed') && this.stats.getStat('exposureRisk') >= 100) {
        await this.triggerEnding('BE_exposure');
        return;
      }

      // 更新UI
      this.updateTimeUI();
      this.updateStatsUI();
      
      // ★ 更新背景音乐（根据游戏阶段）
      this.updateBGMForContext();

      // （旧记忆系统已废弃，新系统每条对话自带 day/location 元数据）

      // ★ 先预加载即将到来的事件 TTS（在 getEvent 前调用 peek）
      this.preloadCurrentEventTTS();

      // 检查是否有剧情事件
      const event = this.story.getEvent(state.day, state.slot, this.stats);

      // ★ 【修复】早晨时段：无论有没有事件，都先显示新一天的转场日期卡
      // 之前只在没有事件时才显示，导致有事件的日子直接跳过转场
      if (state.slot === 'morning') {
        await this.showDayStart(event?.location);
      }
      if (event) {
        // ★ 跳转到剧情事件的场景背景（预加载在背景切换时继续进行）
        if (event.location) {
          await this.transitionToLocation(event.location);
        }
        
        // ★ 播放主场景
        const shouldStop = await this.playEventScene(event);
        if (shouldStop) return;
        
        // ★ 应用事件效果（注意：如果场景中有选择，选择的效果已经在 showChoice 中应用了）
        // 只有在没有选择或选择没有效果时才应用事件的基础效果
        // 检查场景中是否有选择步骤
        const hasChoiceInScene = event.scene.some((step: any) => step.type === 'choice' || step.type === 'coreChoice');
        if (event.effects && !hasChoiceInScene) {
          const changes = this.stats.applyChanges(event.effects as any);
          this.showStatChanges(changes as any);
        }
        
        // ★ 设置事件 flag
        if (event.flag) {
          this.stats.setFlag(event.flag);
        }
        
        // ★ 解锁内容
        if (event.unlocks) {
          for (const unlock of event.unlocks) {
            this.stats.setFlag(unlock);
          }
        }
        
        // ★ 同步剧情事件到 NPC 记忆系统
        this.syncEventToNPCMemory(event).catch(err => console.warn('记忆同步失败:', err));
        
        // ★ 检查是否有分支场景需要播放
        const branchFlag = this.story.getCurrentBranchFlag();
        if (branchFlag && event.branches && event.branches[branchFlag]) {
          const branch = event.branches[branchFlag];
          await this.playScene(branch.scene);
          if (branch.effects) {
            const changes = this.stats.applyChanges(branch.effects as any);
            this.showStatChanges(changes as any);
          }
          // ★ 分支的自由对话
          if (branch.freeDialogue && branch.freeDialogue.enabled) {
            await this.enterFreeDialogueMode(branch.freeDialogue);
          }
          this.story.setCurrentBranchFlag(null);
        }
        // ★ 主事件的自由对话
        else if (event.freeDialogue && event.freeDialogue.enabled) {
          // 检查自由对话条件
          if (!event.freeDialogue.condition || this.story.checkCondition(event.freeDialogue.condition, this.stats)) {
            await this.enterFreeDialogueMode(event.freeDialogue);
          }
        }
        
        // ★ 【重要】剧情事件结束后自动存档，保存所有状态变化
        this.autosave();
      }

      // ★ ========== 停课/限制行动逻辑 ==========
      // Day25: 真相揭露当天，被叫去教务室后不能再活动
      // Day26-27: 停课期间，整天待在宿舍，只有剧情事件
      // Day28+: 恢复有限活动
      const isSuspended = this.stats.hasFlag('truth_revealed') && (
        state.day === 25 ||  // 真相揭露当天
        state.day === 26 ||  // 停课第一天
        state.day === 27     // 停课第二天
      );

      // 早晨时段跳过行动选择（直接进入下一时段）
      if (state.slot === 'morning') {
        this.time.advanceSlot();
        continue;
      }

      // ★ 停课期间：跳过行动选择，显示停课提示后直接推进
      if (isSuspended) {
        await this.showSuspensionNotice(state.day, state.slot);
        // 直接推进时段，不进入行动选择
        const needNewDay = this.time.advanceSlot();
        this.autosave();
        if (needNewDay) {
          await this.endDay();
          this.autosave();
          if (!this.time.advanceDay()) {
            await this.triggerFinalEnding();
            return;
          }
        }
        continue;
      }

      // ★ 时段开始：预计算NPC位置（一次确定，面板和实际一致）
      // ★ 传入当前天数，让昨天的对话互动影响NPC出现概率
      this.npcManager.rollNPCLocations(state.slot, state.isWeekend, state.day);

      // 时段过渡
      await this.showSlotTransition(state.slot, state.day, !!event);

      // 下午/晚上：让玩家选择行动
      await this.showActionSelection();

      // 推进时段（★ 先推进再存档，防止读档卡 bug 重复刷数值）
      const needNewDay = this.time.advanceSlot();
      
      // ★ 时段推进后再存档
      this.autosave();
      
      if (needNewDay) {
        await this.endDay();
        this.autosave();
        if (!this.time.advanceDay()) {
          // 游戏结束
          await this.triggerFinalEnding();
          return;
        }
      }
    }
  }

  // ===================== NPC 记忆同步 =====================

  /**
   * ★ 【核心功能】将剧情事件同步到 NPC 记忆系统
   * 这样在自由对话时，NPC 能够正确引用剧情中发生的事情
   * 
   * 例如：念安送手链的事件完成后，会自动将"送了手链"这个信息
   * 同步到念安的记忆中，避免自由对话时说成"送了围巾"
   */
  private async syncEventToNPCMemory(event: GameEvent): Promise<void> {
    if (!event.npcMemorySync || event.npcMemorySync.length === 0) {
      return;
    }

    const currentDay = this.time.getState().day;

    for (const syncConfig of event.npcMemorySync) {
      // 检查同步条件
      if (syncConfig.condition) {
        if (!this.story.checkCondition(syncConfig.condition, this.stats)) {
          console.log(`⏭️ 跳过记忆同步 [${syncConfig.npcId}]: 条件不满足`);
          continue;
        }
      }

      // 添加事件到 NPC 记忆
      await this.npcMemory.addEvent(
        syncConfig.npcId,
        syncConfig.summary,
        syncConfig.importance,
        currentDay,
        syncConfig.tags,
        event.location,
        syncConfig.emotionalImpact
      );

      console.log(`✅ 已同步记忆到 [${syncConfig.npcId}]: ${syncConfig.summary.slice(0, 30)}...`);
    }
  }

  // ===================== 场景播放 =====================

  /**
   * 播放事件场景，返回是否应该停止游戏循环
   */
  private async playEventScene(event: GameEvent): Promise<boolean> {
    const shouldStop = await this.playScene(event.scene);
    return shouldStop;
  }

  /**
   * 播放场景步骤，返回是否应该停止（遇到结局）
   */
  private async playScene(scene: SceneStep[]): Promise<boolean> {
    this.enterSceneMode();
    
    // ★ 预加载第一句有语音的台词
    this.preloadNextDialogueTTS(scene, 0);
    
    for (let i = 0; i < scene.length; i++) {
      const step = scene[i];
      // ★ 检查步骤条件
      if (step.condition) {
        // 检查 selectedOption 条件（基于最后选择的选项索引）
        if (step.condition.selectedOption !== undefined) {
          const opt = step.condition.selectedOption;
          // 支持单个数字或数组格式
          const allowedIndices = Array.isArray(opt) ? opt : [opt];
          if (!allowedIndices.includes(this.lastSelectedOptionIndex)) {
            continue; // 跳过不符合选择条件的步骤
          }
        }
        // 检查其他条件（跳过 selectedOption，已单独处理）
        const otherConditions = { ...step.condition };
        delete otherConditions.selectedOption;
        if (Object.keys(otherConditions).length > 0 && !this.story.checkCondition(otherConditions, this.stats)) {
          continue;
        }
      }

      switch (step.type) {
        case 'narration':
          // ★ 旁白时检查是否需要保留立绘
          // 如果下一个步骤是同一角色的对话，保留立绘；否则隐藏
          {
            const nextStep = scene[i + 1];
            const prevStep = i > 0 ? scene[i - 1] : null;
            // 检查前后步骤是否涉及同一角色
            const prevNpcId = prevStep?.npcId;
            const nextNpcId = nextStep?.npcId;
            // 如果前一个是对话，下一个也是同一角色的对话，保留立绘
            const shouldKeepCharacter = prevNpcId && nextNpcId && prevNpcId === nextNpcId;
            if (!shouldKeepCharacter && this.currentNpcId) {
              this.hideCharacter();
              this.currentNpcId = null;
            }
          }
          await this.showNarration(step.text || '');
          // ★ 记录旁白到剧情历史（用于自由对话上下文），标记关联的 NPC
          this.recentSceneDialogues.push({ speaker: t('ui.narrationSpeaker'), text: step.text || '', npcId: step.npcId || undefined });
          if (this.recentSceneDialogues.length > 20) this.recentSceneDialogues.shift();
          // ★ 记录到完整历史
          this.addToHistory('narration', step.text || '');
          break;
        case 'sceneTransition':
          if (step.location) {
            await this.transitionToLocation(step.location);
          }
          break;
        case 'dialogue':
          if (step.npcId) {
            // ★ CG模式下不显示角色立绘，避免立绘叠加在CG上
            if (!this.isCGActive) {
              this.showCharacter(step.npcId, step.expression || 'neutral');
            }
            this.currentNpcId = step.npcId;
            // ★ 第一次在剧情中遇见NPC时自动解锁
            if (!this.stats.hasFlag(`met_${step.npcId}`)) {
              this.stats.setFlag(`met_${step.npcId}`);
            }
          }
          // ★ 预加载下一句台词的 TTS（当前句播放时，下一句已经在合成了）
          this.preloadNextDialogueTTS(scene, i + 1);
          // ★ 使用预加载的 TTS 音频（如果已缓存则零延迟）
          await this.showDialogueWithPreload(step.speaker || '', step.text || '', step.npcId, step.expression);
          // ★ 记录对话到历史（用于自由对话上下文），标记 NPC ID
          this.recentSceneDialogues.push({ speaker: step.speaker || '???', text: step.text || '', npcId: step.npcId || undefined });
          if (this.recentSceneDialogues.length > 20) this.recentSceneDialogues.shift();
          // ★ 记录到完整历史
          this.addToHistory('dialogue', step.text || '', step.speaker);
          // ★ 【修复】记录剧情对话到 NPC 记忆系统
          if (step.npcId && step.text) {
            const dayNum = this.time.getCurrentDay();
            this.npcMemory.addDialogue(
              step.npcId,
              'npc',
              step.speaker || step.npcId,
              step.text,
              dayNum,
              this.currentLocationId
            );
          }
          break;
        case 'innerMonologue':
          await this.showInnerMonologue(step.text || '');
          // ★ 记录内心独白到历史（标记关联的 NPC）
          this.recentSceneDialogues.push({ speaker: t('ui.innerSpeaker'), text: step.text || '', npcId: step.npcId || undefined });
          if (this.recentSceneDialogues.length > 20) this.recentSceneDialogues.shift();
          // ★ 记录到完整历史
          this.addToHistory('innerMonologue', step.text || '');
          break;
        case 'choice':
        case 'coreChoice':
          if (step.options) {
            await this.showChoice(step.prompt || '', step.options);
          }
          break;
        case 'examCheck':
          await this.handleExamCheck(step);
          break;
        case 'routeLockCheck':
          await this.handleRouteLock();
          break;
        case 'endingCheck':
          await this.triggerFinalEnding();
          this.exitSceneMode();
          return true;
        case 'ending':
          if (step.endingId) {
            await this.triggerEnding(step.endingId);
            this.exitSceneMode();
            return true;
          }
          break;
        case 'endingBranch':
          // ★ 结局分支处理
          if (step.conditions) {
            const result = await this.handleEndingBranch(step.conditions);
            if (result) {
              this.exitSceneMode();
              return true;
            }
          }
          break;
        case 'cg':
          // ★ CG显示（单次，点击后消失）
          if (step.image) {
            await this.showCG(step.image, step.caption);
          }
          break;
        case 'cgStart':
          // ★ 开始持续显示CG（对话叠加在上面）
          if (step.image) {
            this.startCG(step.image, step.caption);
          }
          break;
        case 'cgEnd':
          // ★ 结束CG显示
          this.endCG();
          break;
      }
    }
    this.exitSceneMode();
    return false;
  }

  /**
   * ★ 处理结局分支
   */
  private async handleEndingBranch(conditions: EndingCondition[]): Promise<boolean> {
    const matched = this.story.determineEndingFromBranch(conditions, this.stats);
    if (matched) {
      // 如果有内嵌场景，先播放
      if (matched.scene && matched.scene.length > 0) {
        this.enterSceneMode();
        for (const step of matched.scene) {
          if (step.type === 'ending' && step.endingId) {
            await this.triggerEnding(step.endingId);
            return true;
          }
          // 播放其他步骤
          await this.playSingleStep(step);
        }
        this.exitSceneMode();
      }
      // 触发结局
      await this.triggerEnding(matched.id);
      return true;
    }
    return false;
  }

  /**
   * 播放单个步骤（用于结局分支内嵌场景）
   */
  private async playSingleStep(step: SceneStep): Promise<void> {
    switch (step.type) {
      case 'narration':
        await this.showNarration(step.text || '');
        break;
      case 'dialogue':
        if (step.npcId) {
          // ★ CG模式下不显示角色立绘
          if (!this.isCGActive) {
            this.showCharacter(step.npcId, step.expression || 'neutral');
          }
          this.currentNpcId = step.npcId;
          // ★ 第一次在剧情中遇见NPC时自动解锁
          if (!this.stats.hasFlag(`met_${step.npcId}`)) {
            this.stats.setFlag(`met_${step.npcId}`);
          }
        }
        // ★ 传递 npcId 和 expression 用于 TTS
        await this.showDialogue(step.speaker || '', step.text || '', step.npcId, step.expression);
        break;
      case 'innerMonologue':
        await this.showInnerMonologue(step.text || '');
        break;
      case 'sceneTransition':
        if (step.location) {
          await this.transitionToLocation(step.location);
        }
        break;
      case 'cg':
        if (step.image) {
          await this.showCG(step.image, step.caption);
        }
        break;
      case 'cgStart':
        if (step.image) {
          this.startCG(step.image, step.caption);
        }
        break;
      case 'cgEnd':
        this.endCG();
        break;
    }
  }

  // ===================== 自由对话模式 =====================

  /**
   * ★ 进入带上下文的自由对话模式
   */
  private async enterFreeDialogueMode(config: FreeDialogueConfig): Promise<void> {
    const npcId = config.npcId;
    const npc = this.npcManager.getConfig(npcId);
    if (!npc) return;

    this.currentNpcId = npcId;
    const npcName = tData(npc.profile.name);
    
    // ★ 【修复】进入自由对话前重置 TTS 队列，防止上一轮残留序号阻塞播放
    this.tts.stop();
    
    // ★ 先显示角色立绘
    this.showCharacter(npcId, 'neutral');
    this.updateNpcStatusUI(npcId);

    // ★ 检查是否触发主动分享记忆
    const memoryShareTriggered = await this.checkMemoryShareTrigger(npcId, npcName, config);
    if (memoryShareTriggered) {
      // 如果触发了记忆分享，记忆分享场景已经处理完毕
      // 直接进入普通的自由对话，不再显示过渡旁白
      // 但仍然需要显示聊天UI
      this.showChatUI(npcId);
      
      // 等待玩家结束对话
      await this.waitForEndInteraction();
      
      // 隐藏聊天UI
      this.hideChatUI();
      
      // 显示退出提示
      if (config.exitPrompt) {
        this.enterSceneMode();
        await this.showNarration(config.exitPrompt);
        this.exitSceneMode();
      }
      
      // ★ 记录互动结果（影响NPC第二天出现位置）
      this.npcManager.recordInteraction(
        npcId,
        this.time.getCurrentDay(),
        this.stats.getAffinity(npcId),
        this.currentLocationId
      );
      this.hideCharacter();
      this.currentFreeDialogueContext = null;
      return; // ★ 重要：提前返回，不执行后面的普通自由对话流程
    }

    // ★ 生成自然的场景过渡旁白
    const transitionNarration = this.generateFreeDialogueTransition(npcId, npcName, config);
    
    this.enterSceneMode();
    await this.showNarration(transitionNarration);
    this.exitSceneMode();

    // ★ 存储自由对话上下文供 LLM 使用（提前存储，供生成开场白使用）
    this.currentFreeDialogueContext = config;

    // ★ 【修复】先将前面的剧情对话同步到 NPC 记忆系统
    // 【重要】只同步与当前 NPC 相关的对话，不把其他 NPC 的对话混入
    const dayNum = this.time.getCurrentDay();
    if (this.recentSceneDialogues.length > 0) {
      let syncCount = 0;
      for (const d of this.recentSceneDialogues) {
        const isNarration = d.speaker === t('ui.narrationSpeaker') || d.speaker === t('ui.innerSpeaker');
        if (isNarration) continue;

        // ★ 筛选：只同步当前 NPC 自己的台词、玩家的台词、以及没有标记 npcId 或标记为当前 NPC 的对话
        const isCurrentNpc = d.speaker === npcName;
        const isOtherNpcDialogue = d.npcId && d.npcId !== npcId;
        if (isOtherNpcDialogue && !isCurrentNpc) continue;

        this.npcMemory.addDialogue(
          npcId,
          isCurrentNpc ? 'npc' : 'player',
          d.speaker,
          d.text,
          dayNum,
          this.currentLocationId
        );
        syncCount++;
      }
      if (syncCount > 0) {
        console.log(`[Memory] 已将 ${syncCount} 条相关剧情对话同步到 ${npcId} 的记忆（过滤了其他NPC的对话）`);
      }
    }

    // ★ 角色先发起话题 - 生成开场白（传入剧情历史）
    const openingLine = await this.generateFreeDialogueOpening(npcId, npc, config, this.recentSceneDialogues);
    
    // ★ 【修复】传入 npcId，让 TTS 播放开场白语音
    await this.showDialogue(npcName, openingLine, npcId);
    
    // ★ 记录到NPC记忆系统
    this.npcMemory.addDialogue(
      npcId,
      'npc',
      npcName,
      openingLine,
      dayNum,
      this.currentLocationId
    );

    // 显示聊天UI（保持立绘显示）
    this.showChatUI(npcId);

    // 等待玩家结束对话
    let turnCount = 0;
    const maxTurns = config.maxTurns || 10;
    let shouldEnd = false;

    // ★ 【修复】保存原始 handleChat 的引用
    const boundOriginalHandleChat = this.handleChat.bind(this);

    // 创建一个等待结束的 Promise
    await new Promise<void>(resolve => {
      const endBtn = document.getElementById('btn-end-interaction')!;
      
      // 监听结束按钮
      const endHandler = () => {
        endBtn.removeEventListener('click', endHandler);
        shouldEnd = true;
        resolve();
      };
      endBtn.addEventListener('click', endHandler);

      // 监听对话轮次
      this.handleChat = async () => {
        await boundOriginalHandleChat();
        turnCount++;
        if (turnCount >= maxTurns && !shouldEnd) {
          shouldEnd = true;
          endBtn.removeEventListener('click', endHandler);
          resolve();
        }
      };
    });

    // ★ 【修复】恢复原始 handleChat
    this.handleChat = boundOriginalHandleChat;

    // ★ 先隐藏聊天输入框（但保留立绘）
    this.inputArea.classList.add('hidden');
    const endBtnEl = document.getElementById('btn-end-interaction');
    if (endBtnEl) endBtnEl.classList.add('hidden');

    // ★ 【新功能】自由对话结束后，LLM 判定暴露值变化
    // ★ 真相揭露后跳过暴露评估（暴露值已冻结，不再有意义）
    if (!this.stats.hasFlag('truth_revealed')) {
      const exposureResult = await this.evaluateDialogueExposure(npcId, npc, dayNum);
      if (exposureResult.gameOver) {
        // ★ 直接暴露身份！游戏结束
        this.stats.applyChanges({ exposureRisk: 100 } as any);
        this.updateStatsUI();
        this.enterSceneMode();
        await this.showNarration(exposureResult.narration);
        this.exitSceneMode();
        this.hideCharacter();
        this.currentFreeDialogueContext = null;
        await this.triggerEnding('BE_exposure');
        return;
      } else if (exposureResult.change !== 0) {
        // 显示暴露值变化
        const changes = this.stats.applyChanges({ exposureRisk: exposureResult.change } as any);
        if (exposureResult.change > 0) {
          this.showNotification(t('exposure.exposureUp', { reason: exposureResult.reason, change: String(exposureResult.change) }));
          // ★ 记录到历史回顾
          this.addToHistory('narration', t('exposure.exposureUp', { reason: exposureResult.reason, change: String(exposureResult.change) }));
        } else {
          this.showNotification(t('exposure.exposureDown', { reason: exposureResult.reason, change: String(exposureResult.change) }));
          this.addToHistory('narration', t('exposure.exposureDown', { reason: exposureResult.reason, change: String(exposureResult.change) }));
        }
        this.updateStatsUI();
      }
    }

    // ★ 显示退出提示并等待玩家点击确认（保留立绘）
    if (config.exitPrompt) {
      this.enterSceneMode();
      await this.showNarration(config.exitPrompt);
      this.exitSceneMode();
    }

    // ★ 记录本次互动结果（影响NPC第二天出现位置）
    this.npcManager.recordInteraction(
      npcId,
      dayNum,
      this.stats.getAffinity(npcId),
      this.currentLocationId
    );

    // 最后隐藏立绘
    this.hideCharacter();
    this.currentFreeDialogueContext = null;
  }

  /**
   * ★ 自由对话结束后，LLM 判定暴露值变化
   * 分析对话内容，判断玩家是否说了暴露身份的话
   */
  // ★ 记录本次对话开始时的对话窗口长度，用于只评估本次新增的对话
  private dialogueStartIndex: number = 0;

  private async evaluateDialogueExposure(
    npcId: string, npc: any, day: number
  ): Promise<{ change: number; reason: string; gameOver: boolean; narration: string }> {
    // ★ 【修复】只取本次对话新增的内容，不评估之前的历史对话
    const memory = this.npcMemory.getMemory(npcId);
    const allDialogues = memory?.currentDialogueWindow.dialogues || [];
    const thisSessionDialogues = allDialogues.slice(this.dialogueStartIndex);
    
    // 如果本次对话中玩家一句话都没说，跳过评估
    const playerDialogues = thisSessionDialogues.filter(d => d.role === 'player');
    if (thisSessionDialogues.length === 0 || playerDialogues.length === 0) {
      return { change: 0, reason: '', gameOver: false, narration: '' };
    }

    // 只提取本次对话的文本
    const dialogueText = thisSessionDialogues
      .map(d => `${d.speaker}: ${d.text}`)
      .join('\n');

    const phase = this.time.getPhaseName();
    const isEarlyPhase = phase === t('phase.survival') || phase === t('phase.icebreak');
    const affinity = this.stats.getAffinity(npcId);
    const npcName = tData(npc.profile.name);

    // ★ 没有 LLM 时用简单规则兜底
    if (!this.llmClient.isAvailable()) {
      const playerMessages = thisSessionDialogues.filter((d: any) => d.role === 'player').map((d: any) => d.text).join(' ');
      const dangerTopics = npc.relationship.dangerTopics || [];
      let dangerCount = 0;
      for (const topic of dangerTopics) {
        if (playerMessages.includes(topic)) dangerCount++;
      }
      if (dangerCount >= 2) return { change: 5, reason: t('exposure.tooManySensitive'), gameOver: false, narration: '' };
      if (dangerCount === 1) return { change: 2, reason: t('exposure.sensitiveTopic'), gameOver: false, narration: '' };
      return { change: 0, reason: '', gameOver: false, narration: '' };
    }

    // ★ 全部交给 LLM 判断
    try {
      const prompt = isEnglish()
        ? `You are the referee for the game "Substitute Lover".

## Background
The player's true identity is "Zhou Chengyi"; he is impersonating his twin brother "Zhou Chengyuan".
Currently Day ${day}, ${phase}. He is talking to ${npcName}.
${npcName}'s relationship with Zhou Chengyuan: ${tData(npc.relationship.withBrother)}
Current affinity: ${affinity}/100

## Recent dialogue
${dialogueText}

## Evaluation criteria
Carefully analyze every line the player (Zhou Chengyuan/Zhou Chengyi) said:

1. **Did he reveal his identity?** (most important!)
   - Did he directly or indirectly admit he is not Zhou Chengyuan?
   - Did he hint at being a substitute, impostor, or twin brother?
   - Did he say something like "the real Chengyuan" implying someone else?
   - Did he mention things he shouldn't know (e.g., admitting he can't recall shared memories)?
   - Note: the player may hint subtly, not necessarily outright

2. **Did he say things inconsistent with Zhou Chengyuan's persona?**
   - Zhou Chengyuan is cold, taciturn, top student in the grade
   - Acting too friendly or unknowledgeable raises suspicion

3. **Did he touch dangerous topics?**
   - Dangerous topics: ${(npc.relationship.dangerTopics || []).join(', ')}

4. **Did he impersonate well?**
   - If the player was cautious and responded appropriately, exposure risk should decrease

## Output (strict JSON)
{"level":"safe/suspicious/dangerous/fatal","exposureChange":0,"reason":"one-sentence explanation"}

level meaning:
- safe: normal conversation, no slip-ups (exposureChange: -3 to 0)
- suspicious: somewhat suspicious but not fatal (exposureChange: 1 to 8)
- dangerous: very risky, close to exposure (exposureChange: 8 to 15)
- fatal: identity directly exposed or discovered (exposureChange: 100)

Output only JSON, nothing else.`
        : `你是游戏《替身恋人》的裁判。

## 背景
玩家的真实身份是"周承逸"，他在冒充自己的双胞胎哥哥"周承远"。
当前是第${day}天，${phase}。他正在和${npcName}对话。
${npcName}和周承远的关系：${tData(npc.relationship.withBrother)}
当前好感度：${affinity}/100

## 刚才的对话
${dialogueText}

## 判断标准
请仔细分析玩家（周承远/周承逸）说的每一句话，判断：

1. **是否暴露了身份？**（最重要！）
   - 是否直接或间接承认自己不是周承远？
   - 是否暗示自己是替身、冒充者、双胞胎弟弟？
   - 是否说了"真正的承远"之类暗示另有其人的话？
   - 是否提到了不该知道的事（比如承认不记得共同回忆）？
   - 注意：玩家可能用隐晦的方式暗示，不一定直说

2. **是否说了不符合"周承远"人设的话？**
   - 周承远是冷漠、寡言、年级第一的学霸
   - 如果玩家表现得太热情、太不了解学校的事，会增加怀疑

3. **是否触及了危险话题？**
   - 危险话题：${(npc.relationship.dangerTopics || []).join('、')}

4. **是否模仿得很好？**
   - 如果玩家很谨慎、回应得体，暴露风险应该降低

## 输出（严格JSON）
{"level":"safe/suspicious/dangerous/fatal","exposureChange":0,"reason":"一句话解释原因"}

level 含义：
- safe: 正常对话，没有破绽（exposureChange: -3 到 0）
- suspicious: 有些可疑但不致命（exposureChange: 1 到 8）
- dangerous: 非常危险，接近暴露（exposureChange: 8 到 15）
- fatal: 直接暴露了身份或被对方识破（exposureChange: 100）

只输出JSON，不要其他内容。`;

      const response = await this.llmClient.callLLMDirect(prompt);
      const match = response.match(/\{[\s\S]*?\}/);
      if (match) {
        const result = JSON.parse(match[0]);
        const level = result.level || 'safe';
        const reason = result.reason || '';

        // ★ fatal 级别：根据阶段和好感度决定后果
        if (level === 'fatal') {
          if (isEarlyPhase) {
            return {
              change: 100, reason: reason || t('exposure.identityExposed'), gameOver: true,
              narration: t('exposure.earlyExposure', { name: npcName })
            };
          } else if (affinity >= 80) {
            return { change: 5, reason: t('exposure.confessHigh', { name: npcName }), gameOver: false, narration: '' };
          } else if (affinity >= 60) {
            return { change: 10, reason: t('exposure.confessMid', { name: npcName }), gameOver: false, narration: '' };
          } else if (affinity >= 40) {
            return { change: 25, reason: t('exposure.confessLow', { name: npcName }), gameOver: false, narration: '' };
          } else {
            return {
              change: 100, reason: reason || t('exposure.identityExposed'), gameOver: true,
              narration: t('exposure.lateExposure', { name: npcName })
            };
          }
        }

        // ★ 非 fatal：限制范围
        const change = Math.max(-3, Math.min(15, result.exposureChange ?? 0));
        return { change, reason, gameOver: false, narration: '' };
      }
    } catch (e) {
      console.warn('暴露值评估失败:', e);
    }

    return { change: 0, reason: '', gameOver: false, narration: '' };
  }

  private currentFreeDialogueContext: FreeDialogueConfig | null = null;

  /**
   * ★ 生成自然的自由对话过渡旁白
   * 根据当前时间、地点和上下文生成简洁的场景描述
   */
  private generateFreeDialogueTransition(npcId: string, npcName: string, config: FreeDialogueConfig): string {
    const state = this.time.getState();
    const locationName = this.getLocationName(this.currentLocationId);
    
    // 根据时间段和地点生成简洁的氛围描述
    const timeLocationDesc: Record<string, Record<string, string>> = {
      morning: {
        classroom: t('scene.morning_classroom'),
        library: t('scene.morning_library'),
        cafeteria: t('scene.morning_cafeteria'),
        default: t('scene.morning_default')
      },
      noon: {
        classroom: t('scene.noon_classroom'),
        library: t('scene.noon_library'),
        cafeteria: t('scene.noon_cafeteria'),
        default: t('scene.noon_default')
      },
      afternoon: {
        classroom: t('scene.afternoon_classroom'),
        library: t('scene.afternoon_library'),
        riverside: t('scene.afternoon_riverside'),
        rooftop: t('scene.afternoon_rooftop'),
        playground: t('scene.afternoon_playground'),
        cafe: t('scene.afternoon_cafe'),
        default: t('scene.afternoon_default')
      },
      evening: {
        classroom: t('scene.evening_classroom'),
        library: t('scene.evening_library'),
        dorm: t('scene.evening_dorm'),
        default: t('scene.evening_default')
      }
    };
    
    // 获取场景描述
    const slotDescs = timeLocationDesc[state.slot] || timeLocationDesc.afternoon;
    const sceneDesc = slotDescs[this.currentLocationId] || slotDescs.default || t('scene.quietDefault', { location: locationName });
    
    // 组合成简洁的过渡旁白（不再描述角色的反应，因为这是剧情延续）
    let narration = `${sceneDesc}。\n\n${t('dialogue.freeChat', { name: npcName })}`;
    
    return narration;
  }

  /**
   * ★ 生成自由对话的角色开场白（集成NPC记忆系统）
   */
  private async generateFreeDialogueOpening(
    npcId: string, 
    npc: any, 
    config: FreeDialogueConfig,
    recentDialogues: Array<{speaker: string, text: string, npcId?: string}> = []
  ): Promise<string> {
    const npcName = tData(npc.profile.name);
    const affinity = this.stats.getAffinity(npcId);
    const currentDay = this.time.getCurrentDay();
    
    // ★ 从NPC记忆系统获取角色记忆上下文
    const memoryPrompt = await this.npcMemory.buildMemoryPrompt(
      npcId,
      config.context || '日常对话',
      currentDay
    );
    
    // ★ 构建前面剧情对话的摘要
    // 【重要】只保留与当前 NPC 相关的对话，过滤掉其他 NPC 的无关内容
    const narrationSpeaker = t('ui.narrationSpeaker');
    const innerSpeaker = t('ui.innerSpeaker');
    const filteredDialogues = recentDialogues.slice(-10).filter(d => {
      if (d.speaker === innerSpeaker) return false;
      if (d.speaker === narrationSpeaker) {
        return !d.npcId || d.npcId === npcId;
      }
      if (d.npcId && d.npcId !== npcId && d.speaker !== t('ui.you') && d.speaker !== '【玩家选择】' && d.speaker !== '[Player Choice]') {
        return false;
      }
      return true;
    });

    let dialogueHistory = '';
    if (filteredDialogues.length > 0) {
      dialogueHistory = isEnglish()
        ? '\n## [Recent dialogue] (Important! Opening must follow these)\n'
        : '\n## 【刚才发生的对话】（重要！开场白必须承接这些内容）\n';
      for (const d of filteredDialogues) {
        dialogueHistory += isEnglish() ? `${d.speaker}: ${d.text}\n` : `${d.speaker}：${d.text}\n`;
      }
    }
    
    // ★ 分析最近对话中的情感线索
    let emotionalContext = '';
    const playerChoices = filteredDialogues.filter(d => d.speaker === '【玩家选择】');
    if (playerChoices.length > 0) {
      const lastChoice = playerChoices[playerChoices.length - 1].text;
      // 分析选择的情感倾向
      if (lastChoice.includes('拒绝') || lastChoice.includes('不要') || lastChoice.includes('算了') || lastChoice.includes('不用') || lastChoice.toLowerCase().includes('refuse') || lastChoice.toLowerCase().includes('no') || lastChoice.toLowerCase().includes('never mind')) {
        emotionalContext = isEnglish()
          ? `\n⚠️ [Emotional cue] He just rejected your kindness ("${lastChoice}"); you should show disappointment, hurt, or embarrassment.`
          : `\n⚠️ 【情感提示】他刚才拒绝了你的好意（"${lastChoice}"），你应该表现出失落、受伤或尴尬的情绪。`;
      } else if (lastChoice.includes('接受') || lastChoice.includes('好') || lastChoice.includes('谢谢') || lastChoice.includes('一起') || lastChoice.toLowerCase().includes('accept') || lastChoice.toLowerCase().includes('yes') || lastChoice.toLowerCase().includes('thank') || lastChoice.toLowerCase().includes('together')) {
        emotionalContext = isEnglish()
          ? `\n💕 [Emotional cue] He just accepted your kindness ("${lastChoice}"); you should show happiness or shyness.`
          : `\n💕 【情感提示】他刚才接受了你的好意（"${lastChoice}"），你应该表现出开心或害羞的情绪。`;
      } else if (lastChoice.includes('敷衍') || lastChoice.includes('随便') || lastChoice.toLowerCase().includes('whatever') || lastChoice.toLowerCase().includes('don\'t care')) {
        emotionalContext = isEnglish()
          ? `\n😔 [Emotional cue] His response was dismissive ("${lastChoice}"); you might feel a bit disappointed.`
          : `\n😔 【情感提示】他刚才的回应很敷衍（"${lastChoice}"），你可能会感到有些失望。`;
      }
    }
    
    // ★ 获取身份认知状态
    const identity = this.getIdentityAwareness(npcId);

    // 尝试用 LLM 生成开场白
    if (this.llmClient.isAvailable()) {
      try {
        const prompt = isEnglish()
          ? `[Role-play task] You are now playing 【${npcName}】 from the romance game "Substitute Lover".

## [Who you are]
- Character: ${npcName} (female)
- Personality: ${npc.personality.type}
- Speaking style: ${npc.personality.speechStyle || 'gentle'}

## [Your awareness of his identity]
${identity.promptHint}

${memoryPrompt}

## [Current scene]
- Situation: ${config.context}
- Location: ${this.getCurrentLocationName()}
- Your (${npcName}'s) emotion: ${config.emotionalState || 'calm'}
- Your affinity toward him: ${affinity}/100
- You call him "${identity.callName}"
- Time: Day ${currentDay} ${this.time.getSlotName()}${this.getSpecialDayInfo(currentDay) ? '\n- ★ ' + this.getSpecialDayInfo(currentDay) : ''}
${dialogueHistory}${emotionalContext}

## [Output requirements]
Speak as ${npcName}, starting or continuing the conversation.
- Call him "${identity.callName}"
${identity.knowsTruth
  ? `- You already know his true identity; your words should reflect this awareness
- No more pretending between you two, but emotions are complex`
  : `- You don't know he might be a substitute; you believe he is "Zhou Chengyuan"`}
- [IMPORTANT] If he just rejected your kindness, you MUST show emotions matching your personality — don't act like nothing happened!
- [IMPORTANT] Must follow up on the dialogue above — no repetition or contradiction
- Must match your personality and current emotions
- 1-2 sentences, natural spoken style
- No quotation marks
- If you already greeted him, don't repeat the greeting
- **You MUST respond in English**

Directly output what ${npcName} says:`
          : `【角色扮演任务】你现在扮演恋爱游戏《替身恋人》中的【${npcName}】。

## 【你是谁】
- 角色名：${npcName}（女生）
- 性格特点：${npc.personality.type}
- 说话风格：${npc.personality.speechStyle || '温柔'}

## 【你对他身份的认知】
${identity.promptHint}

${memoryPrompt}

## 【当前场景】
- 情境：${config.context}
- 地点：${this.getCurrentLocationName()}
- 你（${npcName}）的情绪：${config.emotionalState || '平静'}
- 你对他的好感度：${affinity}/100
- 你叫他"${identity.callName}"
- 时间：第${currentDay}天 ${this.time.getSlotName()}${this.getSpecialDayInfo(currentDay) ? '\n- ★ ' + this.getSpecialDayInfo(currentDay) : ''}
${dialogueHistory}${emotionalContext}

## 【输出要求】
以${npcName}的身份说一句话，开启或继续对话。
- 称呼他为"${identity.callName}"
${identity.knowsTruth
  ? `- 你已经知道他的真实身份，说话时要体现"知情"的状态
- 你们之间不需要伪装了，但情感是复杂的`
  : `- 你不知道他可能是替身，你认为他就是"周承远"`}
- 【重要】如果他刚才拒绝了你的好意，你必须表现出符合你性格的情绪，不能若无其事！
- 【重要】必须承接上面的对话内容，不能重复或矛盾
- 要符合你的性格和当前情绪
- 1-2句话，自然口语化
- 不要用引号包裹
- 如果刚才已经打过招呼，不要再重复问候

直接输出${npcName}说的话：`;

        const response = await this.llmClient.callLLMDirect(prompt);
        if (response && response.trim()) {
          return response.trim().replace(/^["']|["']$/g, '');
        }
      } catch (e) {
        console.error('Failed to generate opening:', e);
      }
    }

    // 降级：使用预设开场白
    return this.getFallbackOpening(npcId, config);
  }

  /**
   * 预设开场白（LLM不可用时使用）
   */
  private getFallbackOpening(npcId: string, config: FreeDialogueConfig): string {
    const emotionalState = config.emotionalState || '';
    const openings: Record<string, Record<string, string>> = {
      lin_shiyu: {
        default: t('openings.shiyu_default'),
        curious: t('openings.shiyu_curious'),
        happy: t('openings.shiyu_happy'),
        nervous: t('openings.shiyu_nervous'),
      },
      zhou_nianan: {
        default: t('openings.nianan_default'),
        happy: t('openings.nianan_happy'),
        worried: t('openings.nianan_worried'),
        shy: t('openings.nianan_shy'),
      },
      shen_zhaolu: {
        default: t('openings.zhaolu_default'),
        curious: t('openings.zhaolu_curious'),
        scheming: t('openings.zhaolu_scheming'),
        friendly: t('openings.zhaolu_friendly'),
      },
    };

    const npcOpenings = openings[npcId] || openings.lin_shiyu;
    
    // 根据情绪状态选择
    if (emotionalState.includes('开心') || emotionalState.includes('高兴')) {
      return npcOpenings.happy || npcOpenings.default;
    }
    if (emotionalState.includes('紧张') || emotionalState.includes('害羞')) {
      return npcOpenings.nervous || npcOpenings.shy || npcOpenings.default;
    }
    if (emotionalState.includes('好奇') || emotionalState.includes('疑惑')) {
      return npcOpenings.curious || npcOpenings.default;
    }
    if (emotionalState.includes('担心') || emotionalState.includes('忧虑')) {
      return npcOpenings.worried || npcOpenings.default;
    }
    
    return npcOpenings.default;
  }

  // ===================== 对话显示 =====================

  private async showNarration(text: string, keepCharacter: boolean = true): Promise<void> {
    // 旁白时默认保留角色立绘（描述当前场景中正在发生的事情）
    if (!keepCharacter) {
      this.hideCharacter();
    }
    this.dialogueName.textContent = '';
    this.dialogueName.style.display = 'none';
    await this.typeText(text);
    this.dialogueIndicator.style.display = 'block';
    await this.waitForClick();
  }

  private async showDialogue(name: string, text: string, npcId?: string, expression?: string): Promise<void> {
    this.dialogueName.textContent = name;
    this.dialogueName.style.display = 'block';
    
    // ★ TTS 和打字机同时开始（不等打字完成再播放）
    if (npcId) {
      this.tts.speak(text, npcId, expression).catch(err => {
        console.warn('[TTS] 播放失败:', err);
      });
    } else {
      console.log(`[TTS] 跳过（无 npcId）: "${name}" 说 "${text.substring(0, 20)}..."`);
    }
    
    await this.typeText(text);
    this.dialogueIndicator.style.display = 'block';
    await this.waitForClick();
  }

  /**
   * ★ 使用预加载的 TTS 显示对话（主线剧情用）
   * TTS 和打字机效果同时开始，音频已提前合成好
   */
  private async showDialogueWithPreload(name: string, text: string, npcId?: string, expression?: string): Promise<void> {
    this.dialogueName.textContent = name;
    this.dialogueName.style.display = 'block';
    
    // ★ 等待预加载完成（最多等 2 秒，不会卡太久）
    if (npcId) {
      await this.tts.waitForPreload(text, npcId, 2000);
      this.tts.speakWithPreload(text, npcId, expression).catch(err => {
        console.warn('[TTS] 播放失败:', err);
      });
    } else {
      console.log(`[TTS] 跳过（无 npcId）: "${name}" 说 "${text.substring(0, 20)}..."`);
    }
    
    await this.typeText(text);
    this.dialogueIndicator.style.display = 'block';
    await this.waitForClick();
  }

  /**
   * ★ 游戏启动/进入新事件时预加载所有对话 TTS
   * 后台批量合成，不阻塞游戏
   * 
   * 【修复】不再排除有 condition 的对话
   * 之前 !step.condition 导致选择分支后的所有对话都不会被预加载
   * 现在预加载所有对话（包括有条件的），多预加载一些不会播放的台词
   * 比起完全没有语音，多花一点 API 调用是值得的
   */
  private preloadCurrentEventTTS(): void {
    const state = this.time.getState();
    const event = this.story.peekEvent ? this.story.peekEvent(state.day, state.slot, this.stats) : null;
    if (!event?.scene) return;

    // 后台预加载所有有 npcId 的对话（包括有条件的）
    let count = 0;
    for (const step of event.scene) {
      if (step.type === 'dialogue' && step.npcId && step.text) {
        this.tts.preload(step.text, step.npcId, step.expression);
        count++;
      }
    }
    if (count > 0) {
      console.log(`[TTS] 预加载 ${count} 句事件对话（含条件分支）`);
    }
  }

  /**
   * ★ 预加载下一句有 npcId 的对话的 TTS
   * 在当前步骤播放时，提前合成下一句的音频
   * 
   * 【修复】不再跳过有 condition 的步骤，而是尝试评估条件
   * 因为选择分支后的对话几乎都有 condition，之前全部跳过导致这些对话没有 TTS
   */
  private preloadNextDialogueTTS(scene: SceneStep[], fromIndex: number): void {
    let preloaded = 0;
    // 向前扫描，找到下一个有 npcId 的 dialogue 步骤（最多预加载2句）
    for (let j = fromIndex; j < scene.length && j < fromIndex + 5 && preloaded < 2; j++) {
      const nextStep = scene[j];
      if (nextStep.type === 'dialogue' && nextStep.npcId && nextStep.text) {
        // ★ 尝试评估条件：如果条件不满足就跳过
        if (nextStep.condition) {
          // 检查 selectedOption 条件
          if (nextStep.condition.selectedOption !== undefined) {
            const opt = nextStep.condition.selectedOption;
            const allowedIndices = Array.isArray(opt) ? opt : [opt];
            if (!allowedIndices.includes(this.lastSelectedOptionIndex)) {
              continue; // 条件不满足，跳过
            }
          }
          // 检查 flag 等其他条件
          const otherConditions = { ...nextStep.condition };
          delete otherConditions.selectedOption;
          if (Object.keys(otherConditions).length > 0 && !this.story.checkCondition(otherConditions, this.stats)) {
            continue; // 条件不满足，跳过
          }
        }
        this.tts.preload(nextStep.text, nextStep.npcId, nextStep.expression);
        preloaded++;
      }
    }
  }

  private async showInnerMonologue(text: string, keepCharacter: boolean = true): Promise<void> {
    // 内心独白时默认保留角色立绘（玩家在看着角色时产生想法）
    if (!keepCharacter) {
      this.hideCharacter();
    }
    this.dialogueName.textContent = t('dialogue.innerMonologue');
    this.dialogueName.style.display = 'block';
    this.dialogueName.classList.add('inner-monologue');
    await this.typeText(text, 25);
    this.dialogueIndicator.style.display = 'block';
    await this.waitForClick();
    this.dialogueName.classList.remove('inner-monologue');
  }

  /**
   * ★ 显示CG（全屏插图）- 单次显示，点击后消失
   */
  private async showCG(imagePath: string, caption?: string): Promise<void> {
    // 隐藏角色立绘
    this.hideCharacter();
    
    // 创建或获取CG层
    let cgLayer = document.getElementById('cg-layer');
    if (!cgLayer) {
      cgLayer = document.createElement('div');
      cgLayer.id = 'cg-layer';
      cgLayer.innerHTML = `
        <img id="cg-image" src="" alt="CG">
        <div id="cg-caption"></div>
        <div id="cg-hint">${t('dialogue.clickContinue')}</div>
      `;
      document.getElementById('game-container')?.appendChild(cgLayer);
    }
    
    const cgImage = document.getElementById('cg-image') as HTMLImageElement;
    const cgCaption = document.getElementById('cg-caption')!;
    
    // ★ 如果CG层已经可见（连续CG切换），先淡出
    if (cgLayer.classList.contains('visible')) {
      cgLayer.classList.add('fading');
      await this.delay(200); // 等待淡出
    }
    
    // 设置CG图片（预加载）
    await new Promise<void>((resolve) => {
      cgImage.onload = () => resolve();
      cgImage.onerror = () => resolve(); // 即使加载失败也继续
      cgImage.src = `assets/cg/${imagePath}`;
    });
    
    cgCaption.textContent = caption || '';
    cgCaption.style.display = caption ? 'block' : 'none';
    
    // 显示CG层（淡入）
    cgLayer.classList.remove('hidden', 'fading');
    cgLayer.classList.add('visible');
    
    // 隐藏对话框
    this.dialogueBox.classList.add('hidden');
    
    // 等待点击CG层
    await new Promise<void>(resolve => {
      const clickHandler = () => {
        cgLayer!.removeEventListener('click', clickHandler);
        resolve();
      };
      cgLayer!.addEventListener('click', clickHandler);
    });
    
    // 隐藏CG层
    cgLayer.classList.remove('visible');
    cgLayer.classList.add('hidden');
    
    // 恢复对话框
    this.dialogueBox.classList.remove('hidden');
  }

  /**
   * ★ 开始持续显示CG（作为背景，对话框叠加在上面）
   */
  private startCG(imagePath: string, _caption?: string): void {
    // ★ 标记CG模式开始
    this.isCGActive = true;
    
    // 隐藏角色立绘
    this.hideCharacter();
    
    // 创建或获取CG层
    let cgLayer = document.getElementById('cg-layer');
    if (!cgLayer) {
      cgLayer = document.createElement('div');
      cgLayer.id = 'cg-layer';
      cgLayer.innerHTML = `
        <img id="cg-image" src="" alt="CG">
        <div id="cg-caption"></div>
      `;
      document.getElementById('game-container')?.appendChild(cgLayer);
    }
    
    const cgImage = document.getElementById('cg-image') as HTMLImageElement;
    const cgCaption = document.getElementById('cg-caption')!;
    
    // ★ 【修复】先隐藏 CG 层，防止闪烁旧图片
    cgLayer.classList.remove('visible');
    cgLayer.classList.add('hidden');
    
    // ★ 预加载新图片，加载完成后再显示
    cgImage.onload = () => {
      cgLayer!.classList.remove('hidden');
      cgLayer!.classList.add('visible', 'persistent');
    };
    cgImage.src = `assets/cg/${imagePath}`;
    
    cgCaption.textContent = '';
    cgCaption.style.display = 'none';
  }

  /**
   * ★ 结束CG显示
   */
  private endCG(): void {
    // ★ 标记CG模式结束
    this.isCGActive = false;
    
    const cgLayer = document.getElementById('cg-layer');
    if (cgLayer) {
      cgLayer.classList.remove('visible', 'persistent');
      cgLayer.classList.add('hidden');
    }
  }

  private skipTyping = false;

  private async typeText(text: string, speed: number = 30): Promise<void> {
    this.isTyping = true;
    this.skipTyping = false;
    this.dialogueText.textContent = '';
    this.dialogueIndicator.style.display = 'none';
    this.dialogueBox.classList.remove('hidden');

    // ★ 点击时跳过打字动画并停止 TTS
    const skipHandler = () => { this.skipTyping = true; this.tts.stop(); };
    this.dialogueBox.addEventListener('click', skipHandler, { once: true });

    for (let i = 0; i < text.length; i++) {
      if (this.skipTyping) {
        // 跳过：直接显示全部文字
        this.dialogueText.textContent = text;
        break;
      }
      this.dialogueText.textContent = text.substring(0, i + 1);
      await this.delay(speed);
    }

    this.dialogueBox.removeEventListener('click', skipHandler);
    this.isTyping = false;
  }

  private waitForClick(): Promise<void> {
    return new Promise(resolve => { this.clickResolver = resolve; });
  }

  // ===================== 选择系统 =====================

  private async showChoice(prompt: string, options: ChoiceOption[]): Promise<void> {
    return new Promise(resolve => {
      // ★ 选项出现时隐藏对话框，避免重叠
      this.dialogueBox.classList.add('hidden');

      // ★ 过滤掉不满足条件的选项
      const availableOptions = options.filter(opt => {
        if (!opt.condition) return true;
        return this.story.checkCondition(opt.condition, this.stats);
      });

      // ★ 【修复】如果所有选项都被过滤掉，直接跳过，不卡死
      if (availableOptions.length === 0) {
        console.warn('[Choice] 所有选项都不满足条件，自动跳过');
        this.dialogueBox.classList.remove('hidden');
        resolve();
        return;
      }

      this.choicePanel.innerHTML = `
        <div class="choice-prompt">${prompt}</div>
        <div class="choice-options">
          ${availableOptions.map((opt, i) => `
            <button class="choice-btn" data-index="${i}">${opt.text}</button>
          `).join('')}
        </div>
      `;
      this.choicePanel.classList.remove('hidden');

      this.choicePanel.querySelectorAll('.choice-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.getAttribute('data-index')!);
          const chosen = availableOptions[idx];
          
          // ★ 记录选择的原始索引（在过滤前的 options 数组中的索引）
          // 找到 chosen 在原始 options 数组中的索引
          const originalIndex = options.findIndex(opt => opt.text === chosen.text);
          this.lastSelectedOptionIndex = originalIndex >= 0 ? originalIndex : idx;
          
          this.choicePanel.classList.add('hidden');
          this.dialogueBox.classList.remove('hidden');

          // 应用效果
          if (chosen.effects) {
            const changes = this.stats.applyChanges(chosen.effects as any);
            this.showStatChanges(changes as any);
          }
          if (chosen.flag) {
            this.stats.setFlag(chosen.flag);
            // ★ 同时设置为当前分支 flag（用于 branches 处理）
            this.story.setCurrentBranchFlag(chosen.flag);
          }
          // ★ 记录选择到NPC记忆系统
          if (this.currentNpcId) {
            this.npcMemory.addEvent(
              this.currentNpcId,
              isEnglish() ? `Player chose: ${chosen.text}` : `玩家选择了：${chosen.text}`,
              0.6,
              this.time.getCurrentDay(),
              chosen.flag ? ['choice', chosen.flag] : ['choice'],
              this.currentLocationId
            ).catch(() => {});
          }
          // ★ 记录到完整历史
          this.addToHistory('choice', isEnglish() ? `Chose: ${chosen.text}` : `选择了：${chosen.text}`);
          // ★ 【重要】记录玩家选择到最近对话历史，让自由对话能感知玩家的选择
          // 标记关联的 NPC，供后续筛选
          this.recentSceneDialogues.push({ 
            speaker: isEnglish() ? '[Player Choice]' : '【玩家选择】', 
            text: chosen.text,
            npcId: this.currentNpcId || undefined
          });
          if (this.recentSceneDialogues.length > 20) this.recentSceneDialogues.shift();
          this.updateStatsUI();
          resolve();
        });
      });
    });
  }

  // ===================== 行动选择 =====================

  private async showActionSelection(): Promise<void> {
    const state = this.time.getState();
    const available = this.actions.getAvailableActions(
      state.day, state.slot, state.phase, state.weather,
      (flag: string) => this.stats.hasFlag(flag)
    );

    // ★ 用预计算的NPC位置（和实际去的时候一致）
    // ★ 只显示已解锁（在剧情中遇见过）的NPC
    const npcAtLocations: Record<string, string[]> = {};
    for (const action of available) {
      if (action.location) {
        const npcs = this.npcManager.getNPCsAtLocation(action.location)
          .filter(npcId => this.stats.hasFlag(`met_${npcId}`)); // ★ 过滤未解锁的NPC
        if (npcs.length) npcAtLocations[action.location] = npcs;
      }
    }

    // 按分类分组
    const categories = new Map<string, typeof available>();
    for (const a of available) {
      const cat = (a as any).category || t('actions.other');
      if (!categories.has(cat)) categories.set(cat, []);
      categories.get(cat)!.push(a);
    }

    return new Promise(resolve => {
      const slotLabel = state.slot === 'afternoon' ? t('actions.afternoonSlot') : t('actions.eveningSlot');
      this.actionPanel.innerHTML = `
        <div class="action-header">
          <span class="action-title">${t('actions.chooseAction')}</span>
          <span class="action-slot-badge">${slotLabel}</span>
          <span class="action-hint">${this.getPhaseHint(state.phase, state.slot)}</span>
        </div>
        <div class="action-grid">
          ${Array.from(categories.entries()).map(([cat, actions]) => `
            <div class="action-category-label">${this.actions.getLocalizedAction(actions[0]).category}</div>
            <div class="action-category-group">
              ${actions.map(action => {
                const npcsHere = action.location ? npcAtLocations[action.location] : null;
                const npcNames = npcsHere?.map(id => this.npcManager.getName(id)).join(', ');
                const adjustedFx = this.actions.adjustEffects(action, state.day);
                const localized = this.actions.getLocalizedAction(action);
                return `
                  <div class="action-card type-${action.type}" data-id="${action.id}">
                    <div class="action-icon">${action.icon}</div>
                    <div class="action-name">${localized.name}</div>
                    <div class="action-desc">${localized.description}</div>
                    ${npcsHere ? `<div class="action-npc">${t('actions.npcHere', { names: npcNames || '' })}</div>` : ''}
                    ${localized.npcHint && !npcsHere ? `<div class="action-hint-text">${localized.npcHint}</div>` : ''}
                    <div class="action-effects">${this.formatEffects(adjustedFx as any)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `).join('')}
        </div>
      `;
      this.actionPanel.classList.remove('hidden');

      this.actionPanel.querySelectorAll('.action-card').forEach(card => {
        card.addEventListener('click', async () => {
          const actionId = card.getAttribute('data-id')!;
          const action = this.actions.getAction(actionId)!;
          this.actionPanel.classList.add('hidden');

          // 执行行动
          await this.executeAction(action, state.day);
          resolve();
        });
      });
    });
  }

  private async executeAction(action: Action, day: number): Promise<void> {
    // ★ 玩家选择了新行动 → 清空旧场景对话，防止无关上下文污染新场景的 NPC
    this.recentSceneDialogues = [];

    // ★ 约会类行动：需要选NPC
    if ((action as any).isDateAction) {
      const minAff = (action as any).dateMinAffinity || 20;
      const loc = action.id === 'deep_talk' ? 'rooftop' : 'cafe';
      const desc = action.id === 'deep_talk' ? t('date.deepTalkDesc') : t('date.cafeDesc');
      const ok = await this.handleDateAction(minAff, loc, desc);
      if (!ok) return;
    }

    // 应用效果
    const adjustedEffects = this.actions.adjustEffects(action, day);
    const changes = this.stats.applyChanges(adjustedEffects);
    this.showStatChanges(changes, adjustedEffects as Record<string, number>);

    // ★ 带转场地跳转到目标地点
    if (action.location) {
      await this.transitionToLocation(action.location);
    } else if (action.type === 'rest') {
      // ★ 回宿舍：独处场景
      await this.transitionToLocation('dorm');
      this.enterSceneMode();
      const restTexts = [
        t('rest.text1'),
        t('rest.text2'),
        t('rest.text3'),
      ];
      await this.showNarration(restTexts[Math.floor(Math.random() * restTexts.length)]);
      this.exitSceneMode();
      this.updateStatsUI();
      return;
    }

    // ★ 用预计算的NPC位置（和面板显示一致）
    // ★ 只显示已解锁（在剧情中遇见过）的NPC
    if (action.location) {
      const npcsHere = this.npcManager.getNPCsAtLocation(action.location)
        .filter(npcId => this.stats.hasFlag(`met_${npcId}`)); // ★ 过滤未解锁的NPC
      if (npcsHere.length > 0) {
        const npcId = npcsHere[0];
        this.currentNpcId = npcId;
        const npcName = this.npcManager.getName(npcId);

        // ★ 【修复】遇到NPC前重置 TTS 队列，防止残留序号阻塞
        this.tts.stop();

        this.showCharacter(npcId, 'neutral');
        this.updateNpcStatusUI(npcId);

        // ★ 显示思考状态，同时用 LLM 生成问候语
        this.dialogueName.textContent = npcName;
        this.dialogueName.style.display = 'block';
        this.dialogueBox.classList.remove('hidden');
        this.dialogueText.innerHTML = '<span class="thinking-text">...</span>';

        const greeting = await this.generateEncounterGreeting(npcId);
        // ★ 记录偶遇事件和问候语到NPC记忆系统
        const encounterDesc = isEnglish()
          ? `Ran into Zhou Chengyuan at ${this.getLocationName(action.location)}`
          : `在${this.getLocationName(action.location)}偶遇了周承远`;
        this.npcMemory.addEvent(npcId, encounterDesc, 0.4, this.time.getCurrentDay(), ['encounter'], this.currentLocationId).catch(() => {});
        this.npcMemory.addDialogue(npcId, 'npc', npcName, greeting, this.time.getCurrentDay(), this.currentLocationId);

        await this.showDialogueNoWait(npcName, greeting, npcId);
        this.showChatUI(npcId);
        await this.waitForEndInteraction();
        this.hideChatUI();
        
        // ★ 对话结束后评估暴露值（真相揭露后跳过）
        if (!this.stats.hasFlag('truth_revealed')) {
          const npcConfig = this.npcManager.getConfig(npcId);
          if (npcConfig) {
            const exposureResult = await this.evaluateDialogueExposure(npcId, npcConfig, day);
            if (exposureResult.gameOver) {
              this.stats.applyChanges({ exposureRisk: 100 } as any);
              this.updateStatsUI();
              this.enterSceneMode();
              await this.showNarration(exposureResult.narration);
              this.exitSceneMode();
              await this.triggerEnding('BE_exposure');
              return;
            } else if (exposureResult.change !== 0) {
              this.stats.applyChanges({ exposureRisk: exposureResult.change } as any);
              if (exposureResult.change > 0) {
                this.showNotification(t('exposure.exposureUp', { reason: exposureResult.reason, change: String(exposureResult.change) }));
                this.addToHistory('narration', t('exposure.exposureUp', { reason: exposureResult.reason, change: String(exposureResult.change) }));
              } else {
                this.showNotification(t('exposure.exposureDown', { reason: exposureResult.reason, change: String(exposureResult.change) }));
                this.addToHistory('narration', t('exposure.exposureDown', { reason: exposureResult.reason, change: String(exposureResult.change) }));
              }
              this.updateStatsUI();
            }
          }
        }
      } else {
        // ★ 独处场所不说"没遇到熟人"
        const soloLocations = ['dorm', 'rooftop'];
        const loc = gameConfig.locations.find(l => l.id === action.location);
        if (loc) {
          this.enterSceneMode();
          if (soloLocations.includes(action.location)) {
            await this.showNarration(tData(loc.description));
          } else {
            await this.showNarration(tData(loc.description) + '\n' + t('dialogue.noOneHere'));
          }
          this.exitSceneMode();
        }
      }
    }

    this.updateStatsUI();
  }

  // ===================== NPC交互 =====================

  private showChatUI(npcId: string): void {
    this.inputArea.classList.remove('hidden');
    const endBtn = document.getElementById('btn-end-interaction');
    if (endBtn) endBtn.classList.remove('hidden');
    // 输入模式：对话框和立绘上移
    this.dialogueBox.classList.add('input-mode');
    this.characterLayer.classList.add('input-mode');
    
    // ★ 记录本次对话开始时的对话窗口长度，暴露值评估只评估从这里开始的新对话
    const memory = this.npcMemory.getMemory(npcId);
    this.dialogueStartIndex = memory?.currentDialogueWindow.dialogues.length || 0;
  }

  private hideChatUI(): void {
    this.inputArea.classList.add('hidden');
    const endBtn = document.getElementById('btn-end-interaction');
    if (endBtn) endBtn.classList.add('hidden');
    // 退出输入模式
    this.dialogueBox.classList.remove('input-mode');
    this.characterLayer.classList.remove('input-mode');
    this.hideCharacter();
  }

  private async handleChat(): Promise<void> {
    const text = this.chatInput.value.trim();
    if (!text || !this.currentNpcId) return;
    this.chatInput.value = '';

    // ★ 发送消息时关闭 AI 建议面板
    this.hideAISuggestions();

    const npcId = this.currentNpcId;
    const npc = this.npcManager.getConfig(npcId);
    if (!npc) return;

    // ★ 记录玩家消息到NPC记忆系统
    const dayNum = this.time.getCurrentDay();
    this.npcMemory.addDialogue(
      npcId,
      'player',
      t('ui.chengyuan'), // 从NPC视角看，玩家是"周承远"
      text,
      dayNum,
      this.currentLocationId
    );
    
    // ★ 【新增】记录玩家消息到历史回顾
    this.addToHistory('dialogue', text, t('ui.you'));

    // 显示思考动画
    this.dialogueName.textContent = tData(npc.profile.name);
    this.dialogueText.innerHTML = `<span class="thinking-text">${t('dialogue.thinking')}</span>`;

    // ★ 从NPC记忆系统获取角色记忆上下文
    const memoryPrompt = await this.npcMemory.buildMemoryPrompt(
      npcId,
      text, // 用玩家输入作为查询，检索相关记忆
      dayNum
    );

    // ★ 从新记忆系统获取上下文
    const recentHistory = this.npcMemory.getRecentDialogueStrings(npcId, 30);
    const todayCount = this.npcMemory.getTodayInteractionCount(npcId, dayNum);
    const phase = this.time.getPhaseName();
    const locName = this.getLocationName(this.currentLocationId);

    // ★ 以角色本人第一人称视角构建上下文
    const affinity = this.stats.getAffinity(npcId);
    const exposureRisk = this.stats.getStat('exposureRisk');

    // ★ 获取自由对话上下文（如果有）
    const freeCtx = this.currentFreeDialogueContext;

    // 根据阶段给出剧情暗示
    let storyHint = '';
    if (freeCtx) {
      // 使用自由对话的特定上下文
      storyHint = freeCtx.context;
      if (freeCtx.specialPrompt) {
        storyHint += '\n' + freeCtx.specialPrompt;
      }
    } else if (phase === '生存期') {
      storyHint = isEnglish() ? 'Midterms are coming, academic pressure is heavy. He seems... different from before lately.' : '期中考试将近，学业压力很大。他最近似乎...和以前不太一样了。';
    } else if (phase === '破冰期') {
      storyHint = isEnglish() ? 'Exams are over, but he\'s changed — the old Chengyuan would never talk to people like this. This change intrigues me.' : '考试过了，但他变了——以前的承远从不会这样主动跟人说话。这种变化让我在意。';
    } else if (phase === '深入期') {
      storyHint = isEnglish() ? 'I\'m more and more certain he\'s different. But strangely... I don\'t dislike who he is now. Maybe it\'s because he changed that I started truly noticing him.' : '我越来越确定，他和以前不一样了。但奇怪的是...我并不讨厌现在的他。也许正因为他变了，我才开始真正注意到他。';
    } else {
      storyHint = isEnglish() ? 'Everything needs an answer now. His changes over these 30 days, those gentle moments... I need to know the truth.' : '一切都到了该有个答案的时候。这30天来他的变化、那些温柔的瞬间...我需要知道真相。';
    }

    // ★ 自由对话的情绪状态
    let emotionalHint = '';
    if (freeCtx && freeCtx.emotionalState) {
      emotionalHint = isEnglish() ? `\nMy current emotion: ${freeCtx.emotionalState}` : `\n我现在的情绪：${freeCtx.emotionalState}`;
    }

    // ★ 自由对话的话题引导
    let topicsHint = '';
    if (freeCtx) {
      if (freeCtx.topicsUnlocked && freeCtx.topicsUnlocked.length > 0) {
        topicsHint = isEnglish() ? `\nTopics we can discuss: ${freeCtx.topicsUnlocked.join(', ')}` : `\n可以聊的话题：${freeCtx.topicsUnlocked.join('、')}`;
      }
      if (freeCtx.dangerTopics && freeCtx.dangerTopics.length > 0) {
        topicsHint += isEnglish() ? `\nDangerous topics (will arouse my suspicion): ${freeCtx.dangerTopics.join(', ')}` : `\n危险话题（会让我起疑）：${freeCtx.dangerTopics.join('、')}`;
      }
    }

    // ★ 构建前面剧情对话的摘要（避免自由对话和剧情冲突）
    // 把旁白/内心独白中的场景事实单独抽出来，强制 LLM 遵守
    // 【重要】只保留与当前 NPC 相关的对话，过滤掉其他 NPC 的无关内容
    let sceneDialogueHint = '';
    if (this.recentSceneDialogues.length > 0) {
      const narrationSpeaker = t('ui.narrationSpeaker');
      const innerSpeaker = t('ui.innerSpeaker');
      const npcName = tData(this.npcManager.getConfig(npcId)?.profile?.name || '');

      // ★ 只保留与当前 NPC 相关的对话：
      // - 旁白：没有标记 npcId 的（通用场景描述），或标记为当前 NPC 的
      // - NPC 台词：只保留当前 NPC 的
      // - 玩家选择/台词：保留
      // - 其他 NPC 的台词：过滤掉
      const relevant = this.recentSceneDialogues.slice(-10).filter(d => {
        if (d.speaker === innerSpeaker) return false;
        if (d.speaker === narrationSpeaker) {
          return !d.npcId || d.npcId === npcId;
        }
        if (d.npcId && d.npcId !== npcId && d.speaker !== t('ui.you') && d.speaker !== '【玩家选择】' && d.speaker !== '[Player Choice]') {
          return false;
        }
        return true;
      });

      const sceneFacts: string[] = [];
      const dialogueLines: string[] = [];

      // ★ 获取身份认知（提前获取，用于旁白视角转换）
      const identityForFacts = this.getIdentityAwareness(npcId);
      const playerCallName = identityForFacts.callName;

      const convertPerspective = (text: string) => {
        if (isEnglish()) {
          return text.replace(/\byou\b/gi, playerCallName).replace(/\byour\b/gi, `${playerCallName}'s`);
        }
        return text
          .replace(/你的/g, `${playerCallName}的`)
          .replace(/你/g, playerCallName);
      };

      for (const d of relevant) {
        if (d.speaker === narrationSpeaker) {
          sceneFacts.push(convertPerspective(d.text));
        } else {
          dialogueLines.push(isEnglish() ? `${d.speaker}: ${d.text}` : `${d.speaker}：${d.text}`);
        }
      }

      if (sceneFacts.length > 0) {
        sceneDialogueHint += isEnglish()
          ? `\n\n## ★ Established scene facts (MUST NOT contradict these)\n${sceneFacts.map(f => `- ${f}`).join('\n')}\n`
          : `\n\n## ★ 已发生的场景事实（绝对不能与这些矛盾）\n${sceneFacts.map(f => `- ${f}`).join('\n')}\n`;
      }
      if (dialogueLines.length > 0) {
        sceneDialogueHint += isEnglish()
          ? `\n## Recent dialogue (don't contradict)\n${dialogueLines.join('\n')}\n`
          : `\n## 刚才的对话（不要矛盾）\n${dialogueLines.join('\n')}\n`;
      }
    }

    // ★ 获取身份认知状态
    const identity = this.getIdentityAwareness(npcId);

    // 根据暴露风险给出危险暗示（仅在不知道真相时有效）
    let suspicionHint = '';
    if (!identity.knowsTruth) {
      if (exposureRisk >= 70) {
        suspicionHint = isEnglish() ? '\n(Lately many classmates have been talking about how he\'s changed. I\'ve noticed too many abnormalities.)' : '\n（最近有很多同学在议论他变了。我也注意到太多反常的地方了。）';
      } else if (exposureRisk >= 40) {
        suspicionHint = isEnglish() ? '\n(Sometimes he says strange things, as if he\'s forgotten certain things... probably just my imagination.)' : '\n（偶尔他会说一些奇怪的话，好像忘记了某些事...大概是我多想了。）';
      }
    }

    // ★ 根据角色 + 好感度 + 阶段 生成个性化对话策略
    const rel = this.stats.getRelationshipLevel(npcId);
    const affinityStrategy = this.getCharacterDialogueStrategy(npcId, affinity, rel.name, phase);

    const gameContext = isEnglish()
      ? `You are ${tData(npc.profile.name)}. Speak and feel entirely as "I".

## Who I am
${tData(npc.profile.description)}
${tData(npc.personality.ghost)}
I have always believed "${tData(npc.personality.the_lie)}".
What I truly desire: ${tData(npc.personality.need)}.

## [CRITICAL] My awareness of his identity
${identity.promptHint}

${memoryPrompt}

## My relationship with him + Dialogue strategy
${affinityStrategy}

## People I know (social network)
${npc.relationship.socialNetwork ? Object.values(npc.relationship.socialNetwork).map((desc: unknown) => `- ${desc}`).join('\n') : '(None yet)'}

## Current situation
Today is Day ${dayNum}, ${phase}. We are at ${locName}.${this.getSpecialDayInfo(dayNum) ? '\n★ ' + this.getSpecialDayInfo(dayNum) : ''}
${todayCount === 0 ? 'First time meeting him today.' : `This is the ${todayCount + 1}th time meeting today.`}
${storyHint}${emotionalHint}${suspicionHint}${topicsHint}
${sceneDialogueHint}

## How I speak
${tData(npc.personality.core)}.
${Object.entries(npc.personality.speech_patterns).map(([k, v]) => `When ${k}: ${(v as string[]).slice(0, 2).join(', ')}`).join('\n')}

## Rules
- I call him "${identity.callName}"
${identity.knowsTruth
  ? `- I already know he's a substitute (Zhou Chengyi); my words should reflect this awareness
- Our conversations no longer need pretense, but emotions are complex
- Based on my personality and affinity, I might feel sorry for him, tease him, or still be processing the deception`
  : `- ${identity.suspicionLevel === 'suspicious' ? 'I strongly suspect he is not the real Zhou Chengyuan; I unconsciously probe' : identity.suspicionLevel === 'slight' ? 'I occasionally feel he is different from before, but don\'t think too much of it' : 'I don\'t know he might be a substitute; I believe he is Zhou Chengyuan'}
- Some of his recent words and behaviors don't match the old Zhou Chengyuan; these topics make me suspicious: ${npc.relationship.dangerTopics.join(', ')}`}
- [Dialogue strategy] Adjust my attitude and tone based on affinity and phase above
- Use natural spoken language, not formal writing. Keep responses to 2-3 sentences.
- Respond based on my current mood and feelings toward him; don't abruptly express affection or hostility.
- [IMPORTANT] Do NOT add parenthetical action/expression descriptions (like "(looks down)" or "(smiles)") in dialogue — these will be read aloud by TTS. Express actions and emotions through the expression field.
- [IMPORTANT] The "Established scene facts" above describe things that ALREADY HAPPENED (item locations, actions, etc.). My dialogue MUST NOT contradict them.
- **You MUST respond in English**`
      : `你是${tData(npc.profile.name)}。请完全以"我"的身份来感受和说话。

## 我是谁
${tData(npc.profile.description)}
${tData(npc.personality.ghost)}
我一直相信"${tData(npc.personality.the_lie)}"。
我真正渴望的是：${tData(npc.personality.need)}。

## 【最重要】我对他身份的认知
${identity.promptHint}

${memoryPrompt}

## 我和他的关系 + 我的对话策略
${affinityStrategy}

## 我认识的人（关系网）
${npc.relationship.socialNetwork ? Object.values(npc.relationship.socialNetwork).map((desc: unknown) => `- ${desc}`).join('\n') : '（暂无其他关系）'}

## 现在的状况
今天是第${dayNum}天，${phase}。我们在${locName}。${this.getSpecialDayInfo(dayNum) ? '\n★ ' + this.getSpecialDayInfo(dayNum) : ''}
${todayCount === 0 ? '今天第一次碰到他。' : `今天已经是第${todayCount + 1}次碰面了。`}
${storyHint}${emotionalHint}${suspicionHint}${topicsHint}
${sceneDialogueHint}

## 我说话的方式
${tData(npc.personality.core)}。
${Object.entries(npc.personality.speech_patterns).map(([k, v]) => `${k}的时候我会说：${(v as string[]).slice(0, 2).join('、')}`).join('\n')}

## 注意
- 我叫他"${identity.callName}"
${identity.knowsTruth
  ? `- 我已经知道他是替身（周承逸），说话时要体现这种"知情"的状态
- 我们之间的对话不再需要伪装，但情感是复杂的
- 根据我的性格和好感度，我可能心疼他、调侃他、或者还在消化被欺骗的事实`
  : `- ${identity.suspicionLevel === 'suspicious' ? '我高度怀疑他不是真正的周承远，会不自觉地试探' : identity.suspicionLevel === 'slight' ? '我偶尔觉得他和以前不一样，但没多想' : '我不知道他可能是替身，我认为他就是"周承远"'}
- 他最近有些话和行为不像以前的周承远，涉及这些话题我会起疑：${npc.relationship.dangerTopics.join('、')}`}
- 【对话策略】根据上面的好感度和阶段来调整我的态度和语气
- 用自然口语回答，不要书面语。一次不要说太长，2-3句话为宜。
- 根据我现在的心情和对他的感觉来回应，不要突兀地表达好感或敌意。
- 【重要】对话内容中不要加括号描述动作或表情（如"（低头）""（笑了笑）"），这些会被语音合成读出来。动作和表情通过 expression 字段表达。
- 【重要】上面"已发生的场景事实"中描述的物品位置、动作等是已经发生的事实，我说的话绝对不能与之矛盾。`;

    // ★ 流式调用 LLM，实时显示对话 + 边生成边播放 TTS
    this.dialogueText.textContent = '';
    this.dialogueBox.classList.remove('hidden');
    
    let currentExpression = 'neutral';
    
    // ★ 【重要】边生成边播放 TTS：尽早发送，减少延迟
    this.tts.resetSequence();  // ★ 重置序号，确保新一轮对话的语音按顺序播放
    let lastTTSSentenceEnd = 0;     // 上次发送 TTS 的位置
    let ttsSentCount = 0;           // 已发送的 TTS 句子数
    // ★ 第一句用逗号就切分（尽快开始播放），后面用句号切分（更自然）
    const firstSplitPattern = /[，。！？…~\n]/;  // 第一句：逗号也触发
    const laterSplitPattern = /[。！？…~\n]/;    // 后续：只在句号处切分

    // ★ 【修复】用 try/catch 包裹 LLM 调用，防止网络错误卡死 UI
    let response;
    try {
      response = await this.llmClient.generateDialogueStream(
        {
          npcName: tData(npc.profile.name),
          npcPersonality: tData(npc.personality.core),
          npcSpeechPatterns: npc.personality.speech_patterns,
          currentEmotion: this.npcManager.getEmotion(npcId),
          affinity,
          event: 'chat',
          playerInput: text,
          recentHistory,
          scene: locName,
          gameContext,
        },
        (chunk, fullDialogue, expression) => {
          // ★ 实时更新对话文本（流式显示）
          this.dialogueText.textContent = fullDialogue;
          
          // ★ 实时更新表情（从流式输出中提取）
          if (expression && expression !== currentExpression) {
            currentExpression = expression;
            this.showCharacter(npcId, currentExpression);
          }
          
          // ★ 边生成边播放 TTS（传入实时的 currentExpression）
          const newText = fullDialogue.substring(lastTTSSentenceEnd);
          const pattern = ttsSentCount === 0 ? firstSplitPattern : laterSplitPattern;
          
          if (pattern.test(newText) && newText.length >= 3) {
            const candidates = ['。', '！', '？', '…', '~', '\n'];
            if (ttsSentCount === 0) candidates.push('，');
            
            let lastEndIdx = -1;
            for (const c of candidates) {
              const idx = newText.lastIndexOf(c);
              if (idx > lastEndIdx) lastEndIdx = idx;
            }
            
            if (lastEndIdx >= 0) {
              const sentence = newText.substring(0, lastEndIdx + 1).trim();
              if (sentence.length > 1) {
                this.tts.speakAsync(sentence, npcId, currentExpression);
                ttsSentCount++;
              }
              lastTTSSentenceEnd += lastEndIdx + 1;
            }
          }
        }
      );
    } catch (error) {
      console.error('LLM 调用失败:', error);
      // ★ 失败时显示友好提示，不卡死
      response = {
        dialogue: '......抱歉，我刚才有点走神。你说什么来着？',
        expression: 'thinking',
        innerThoughts: '',
        emotionChange: { valence: 0, arousal: 0 },
        affinityChange: 0,
      };
      this.dialogueText.textContent = response.dialogue;
    }

    // ★ 发送剩余未播放的文本（用最终确定的表情）
    const finalExpression = response.expression || currentExpression;
    const remaining = response.dialogue.substring(lastTTSSentenceEnd).trim();
    if (remaining.length > 1) {
      console.log(`[TTS] 发送剩余 (表情:${finalExpression}): "${remaining.substring(0, 20)}..."`);
      this.tts.speakAsync(remaining, npcId, finalExpression);
    }

    // 更新表情（最终确认）
    currentExpression = finalExpression;
    this.showCharacter(npcId, currentExpression);

    // ★ 记录NPC回复到NPC记忆系统
    this.npcMemory.addDialogue(
      npcId,
      'npc',
      tData(npc.profile.name),
      response.dialogue,
      dayNum,
      this.currentLocationId
    );
    
    // ★ 【新增】记录NPC回复到历史回顾
    this.addToHistory('dialogue', response.dialogue, tData(npc.profile.name));

    // ★ 对话影响数值：不仅仅是好感度
    if (response.affinityChange) {
      this.applyAffinityChange(npcId, response.affinityChange);
    }
    if (response.emotionChange) {
      this.npcManager.updateEmotion(npcId, response.emotionChange);
    }

    // ★ 每次对话都有微小的数值影响
    // 社交行为：暴露风险微增（越聊越容易说错话）
    const riskDelta = Math.random() < 0.3 ? 1 : 0; // 30%概率暴露+1
    // 花时间聊天 → 学业微降（时间都用来社交了）
    const acadDelta = Math.random() < 0.2 ? -1 : 0; // 20%概率学业-1
    // 朝露特殊：跟她聊天暴露风险更高
    const zhaoluBonus = npcId === 'shen_zhaolu' ? (Math.random() < 0.4 ? 2 : 0) : 0;

    const sideEffects: Record<string, number> = {};
    if (riskDelta + zhaoluBonus > 0) sideEffects.exposureRisk = riskDelta + zhaoluBonus;
    if (acadDelta < 0) sideEffects.academics = acadDelta;

    if (Object.keys(sideEffects).length > 0) {
      this.stats.applyChanges(sideEffects as any);
    }

    this.updateStatsUI();
    this.updateNpcStatusUI(npcId);

    // ★ 【重要】每次对话后，添加一个简短的事件记录到 NPC 记忆
    // 这样每日反思才能基于当天的互动生成
    const dialogueSummary = isEnglish()
      ? `Chatted with ${tData(npc.profile.name)} at ${this.getLocationName(this.currentLocationId)}`
      : `和${tData(npc.profile.name)}在${this.getLocationName(this.currentLocationId)}聊天`;
    await this.npcMemory.addEvent(
      npcId,
      dialogueSummary,
      0.3, // 普通对话重要性较低
      dayNum,
      ['dialogue', 'chat'],
      this.currentLocationId
    );
  }

  private waitForEndInteraction(): Promise<void> {
    return new Promise(resolve => {
      const btn = document.getElementById('btn-end-interaction')!;
      const handler = () => { btn.removeEventListener('click', handler); resolve(); };
      btn.addEventListener('click', handler);
    });
  }

  // ===================== 午休约会 =====================

  private async handleDateAction(minAff: number = 20, locId: string = 'cafe', desc: string = '一起'): Promise<boolean> {
    const npcs = this.npcManager.getAllNPCs();
    const eligible = npcs.filter(n => this.stats.getAffinity(n.id) >= minAff);

    if (eligible.length === 0) {
      this.enterSceneMode();
      await this.showNarration(t('date.noEligible', { min: String(minAff) }));
      this.exitSceneMode();
      return false;
    }

    return new Promise(resolve => {
      this.choicePanel.innerHTML = `
        <div class="choice-prompt">${t('date.invitePrompt', { desc })}</div>
        <div class="choice-options">
          ${eligible.map(n => {
            const aff = this.stats.getAffinity(n.id);
            const rel = this.stats.getRelationshipLevel(n.id);
            return `<button class="choice-btn" data-npc="${n.id}">
              ${tData(n.profile.name)} — ${rel.emoji} ${rel.name} (♥${aff})
            </button>`;
          }).join('')}
          <button class="choice-btn" data-npc="cancel" style="opacity:0.6">${t('date.cancelBtn')}</button>
        </div>
      `;
      this.choicePanel.classList.remove('hidden');
      this.dialogueBox.classList.add('hidden');

      this.choicePanel.querySelectorAll('.choice-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const npcId = btn.getAttribute('data-npc')!;
          this.choicePanel.classList.add('hidden');

          if (npcId === 'cancel') { resolve(false); return; }

          await this.transitionToLocation(locId);
          this.currentNpcId = npcId;
          const npcName = this.npcManager.getName(npcId);

          // ★ 【修复】重置 TTS 队列
          this.tts.stop();

          this.showCharacter(npcId, 'neutral');
          this.updateNpcStatusUI(npcId);

          // ★ 记录约会事件到NPC记忆系统
          const dateDesc = isEnglish()
            ? `Zhou Chengyuan invited ${npcName} to ${desc}`
            : `周承远邀请${npcName}${desc}`;
          this.npcMemory.addEvent(npcId, dateDesc, 0.6, this.time.getCurrentDay(), ['date'], this.currentLocationId).catch(() => {});

          // ★ 显示思考状态，同时用 LLM 生成问候语
          this.dialogueName.textContent = npcName;
          this.dialogueName.style.display = 'block';
          this.dialogueBox.classList.remove('hidden');
          this.dialogueText.innerHTML = '<span class="thinking-text">...</span>';

          const dateGreeting = await this.generateEncounterGreeting(npcId);
          this.npcMemory.addDialogue(npcId, 'npc', npcName, dateGreeting, this.time.getCurrentDay(), this.currentLocationId);

          await this.showDialogueNoWait(npcName, dateGreeting, npcId);
          this.showChatUI(npcId);
          await this.waitForEndInteraction();
          this.hideChatUI();
          resolve(true);
        });
      });
    });
  }

  // ===================== AI 建议 =====================

  private async showAISuggestions(): Promise<void> {
    if (!this.currentNpcId) return;

    const npc = this.npcManager.getConfig(this.currentNpcId);
    if (!npc) return;

    // 显示加载状态
    const typeLabels: Record<string, string> = {
      friendly: t('dialogue.aiSuggestFriendly'), romantic: t('dialogue.aiSuggestRomantic'),
      playful: t('dialogue.aiSuggestPlayful'), investigative: t('dialogue.aiSuggestInvestigative'),
    };

    this.aiSuggestionsList.innerHTML = `<div class="ai-loading">${t('dialogue.aiSuggestLoading')}</div>`;
    this.aiSuggestionsPanel.classList.remove('hidden');

    // 获取当前对话框显示的内容作为上下文
    const currentDialogue = this.dialogueText.textContent || '';
    const currentSpeaker = this.dialogueName.textContent || '';
    
    // 获取自由对话上下文（如果有）
    const freeDialogueContext = this.currentFreeDialogueContext;
    
    // 构建更丰富的上下文
    const contextInfo = freeDialogueContext ? {
      eventContext: freeDialogueContext.context,
      emotionalState: freeDialogueContext.emotionalState,
      topicsUnlocked: freeDialogueContext.topicsUnlocked,
      dangerTopics: freeDialogueContext.dangerTopics,
      specialPrompt: freeDialogueContext.specialPrompt,
    } : undefined;

    // 调用LLM生成建议（带完整上下文）
    const currentDay = this.time.getCurrentDay();
    const suggestions = await this.llmClient.generateSuggestions({
      npcName: tData(npc.profile.name),
      npcPersonality: npc.personality.type,
      affinity: this.stats.getAffinity(this.currentNpcId),
      scene: this.getCurrentLocationName(),
      recentHistory: this.npcMemory.getRecentDialogueStrings(this.currentNpcId, 6),
      gameDay: currentDay,
      phase: this.time.getPhaseName(),
      timeSlot: this.time.getSlotName(),
      currentDialogue: currentDialogue ? `${currentSpeaker}: ${currentDialogue}` : undefined,
      specialDayInfo: this.getSpecialDayInfo(currentDay),
      freeDialogueContext: contextInfo,
      playerStats: {
        academic: this.stats.getStat('academics'),
        exposure: this.stats.getStat('exposureRisk'),
        selfIdentity: this.stats.getStat('selfIdentity'),
      },
    });

    // 渲染建议列表
    this.aiSuggestionsList.innerHTML = suggestions.map(s => `
      <div class="ai-suggestion-item" data-text="${this.escapeHtml(s.text)}">
        <span class="suggestion-type type-${s.type}">${typeLabels[s.type] || '💬 ' + s.type}</span>
        <span class="suggestion-text">${this.escapeHtml(s.text)}</span>
      </div>
    `).join('');

    // 绑定点击事件
    this.aiSuggestionsList.querySelectorAll('.ai-suggestion-item').forEach(item => {
      item.addEventListener('click', () => {
        const text = item.getAttribute('data-text');
        if (text && this.chatInput) {
          this.chatInput.value = text;
          this.chatInput.focus();
          // ★ 高亮选中的建议项
          this.aiSuggestionsList.querySelectorAll('.ai-suggestion-item').forEach(el => el.classList.remove('selected'));
          item.classList.add('selected');
        }
      });
    });
  }

  private hideAISuggestions(): void {
    this.aiSuggestionsPanel.classList.add('hidden');
  }

  private escapeHtml(text: string): string {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // ===================== 结局系统 =====================

  private async handleExamCheck(step: SceneStep): Promise<void> {
    const value = this.stats.getStat(step.statKey as any);
    if (value >= (step.passThreshold || 60)) {
      if (step.passScene) await this.playScene(step.passScene);
    } else {
      if (step.failScene) await this.playScene(step.failScene);
    }
  }

  private async handleRouteLock(): Promise<void> {
    // ★ 如果已经锁定了路线，跳过选择
    if (this.stats.getLockedRoute()) {
      const name = this.npcManager.getName(this.stats.getLockedRoute()!);
      await this.showNarration(t('route.routeAlreadyLocked', { name }));
      return;
    }

    // ★ 强制路线选择 — 玩家必须选一个女主
    const npcs = [
      { id: 'zhou_nianan', name: t('npc.nianan'), emoji: '💗', desc: t('npc.niananDesc') },
      { id: 'lin_shiyu', name: t('npc.shiyu'), emoji: '💜', desc: t('npc.shiyuDesc') },
      { id: 'shen_zhaolu', name: t('npc.zhaolu'), emoji: '💙', desc: t('npc.zhaoluDesc') },
    ];

    await this.showNarration(t('route.chooseRoute'));

    // 构建强制选择面板（横排排列）
    const selectedRoute = await new Promise<string>(resolve => {
      this.choicePanel.innerHTML = `
        <div class="choice-prompt">${t('route.choosePrompt')}</div>
        <div class="route-lock-row">
          ${npcs.map(npc => {
            const affinity = this.stats.getAffinity(npc.id);
            const rel = this.stats.getRelationshipLevel(npc.id);
            return `
              <button class="route-lock-btn" data-npc="${npc.id}">
                <span class="route-lock-emoji">${npc.emoji}</span>
                <span class="route-lock-name">${npc.name}</span>
                <span class="route-lock-desc">${npc.desc}</span>
                <span class="route-lock-affinity">${t('route.affinityLabel', { emoji: rel.emoji, name: rel.name, affinity: String(affinity) })}</span>
              </button>
            `;
          }).join('')}
        </div>
      `;
      this.choicePanel.classList.remove('hidden');
      this.dialogueBox.classList.add('hidden');

      this.choicePanel.querySelectorAll('.route-lock-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          const npcId = btn.getAttribute('data-npc')!;
          this.choicePanel.classList.add('hidden');
          this.dialogueBox.classList.remove('hidden');
          resolve(npcId);
        });
      });
    });

    // 锁定路线
    this.stats.manualLockRoute(selectedRoute);
    const selectedName = this.npcManager.getName(selectedRoute);
    this.updateStatsUI();
    this.autosave();

    await this.showNarration(t('route.routeLockedMsg', { name: selectedName }));
  }

  // ===================== GM 控制台 =====================

  private gmLog(msg: string): void {
    const log = document.getElementById('gm-log');
    if (!log) return;
    log.classList.add('active');
    log.textContent = `[GM] ${msg}\n` + (log.textContent || '');
  }

  private syncGMPanel(): void {
    const s = this.stats.getStats();
    const setVal = (id: string, v: number) => {
      const slider = document.getElementById(id) as HTMLInputElement;
      const label = document.getElementById(id + '-val');
      if (slider) slider.value = String(v);
      if (label) label.textContent = String(v);
    };
    setVal('gm-academics', s.academics);
    setVal('gm-exposure', s.exposureRisk);
    setVal('gm-selfid', s.selfIdentity);
    setVal('gm-aff-nianan', s.affinityNianan);
    setVal('gm-aff-shiyu', s.affinityShiyu);
    setVal('gm-aff-zhaolu', s.affinityZhaolu);

    const dayInput = document.getElementById('gm-jump-day') as HTMLInputElement;
    if (dayInput) dayInput.value = String(this.time.getCurrentDay());

    // flags
    const currentFlags = this.stats.getFlags();
    document.querySelectorAll('#gm-flags input[type="checkbox"]').forEach(cb => {
      const flag = (cb as HTMLInputElement).dataset.flag;
      if (flag) (cb as HTMLInputElement).checked = currentFlags.includes(flag);
    });

    // route
    const routeSelect = document.getElementById('gm-route') as HTMLSelectElement;
    if (routeSelect) routeSelect.value = this.stats.getLockedRoute() || '';
  }

  private initGMPanel(): void {
    // Slider real-time display
    const sliders = ['gm-academics', 'gm-exposure', 'gm-selfid', 'gm-aff-nianan', 'gm-aff-shiyu', 'gm-aff-zhaolu'];
    for (const id of sliders) {
      const slider = document.getElementById(id);
      slider?.addEventListener('input', () => {
        const label = document.getElementById(id + '-val');
        if (label) label.textContent = (slider as HTMLInputElement).value;
      });
    }

    // Apply stats
    document.getElementById('gm-apply-stats')?.addEventListener('click', () => {
      const getV = (id: string) => parseInt((document.getElementById(id) as HTMLInputElement)?.value || '0');
      const s = this.stats.getStats();
      const changes: Record<string, number> = {
        academics: getV('gm-academics') - s.academics,
        exposureRisk: getV('gm-exposure') - s.exposureRisk,
        selfIdentity: getV('gm-selfid') - s.selfIdentity,
        affinityNianan: getV('gm-aff-nianan') - s.affinityNianan,
        affinityShiyu: getV('gm-aff-shiyu') - s.affinityShiyu,
        affinityZhaolu: getV('gm-aff-zhaolu') - s.affinityZhaolu,
      };
      this.stats.applyChanges(changes as any);
      this.updateStatsUI();
      this.gmLog(`数值已更新`);
    });

    // Jump day
    document.getElementById('gm-jump')?.addEventListener('click', () => {
      const day = parseInt((document.getElementById('gm-jump-day') as HTMLInputElement)?.value || '1');
      if (day >= 1 && day <= 30) {
        this.time.setDay(day);
        this.time.setSlot('morning');
        this.stats.setCurrentDay(day);
        this.updateTimeUI();
        this.updateStatsUI();
        this.gmLog(`已跳转到第 ${day} 天`);
      }
    });

    // Apply flags
    document.getElementById('gm-apply-flags')?.addEventListener('click', () => {
      let count = 0;
      document.querySelectorAll('#gm-flags input[type="checkbox"]').forEach(cb => {
        const el = cb as HTMLInputElement;
        const flag = el.dataset.flag;
        if (flag && el.checked && !this.stats.hasFlag(flag)) {
          this.stats.setFlag(flag);
          count++;
        }
      });
      const customFlag = (document.getElementById('gm-custom-flag') as HTMLInputElement)?.value.trim();
      if (customFlag) {
        this.stats.setFlag(customFlag);
        count++;
        (document.getElementById('gm-custom-flag') as HTMLInputElement).value = '';
      }
      this.updateStatsUI();
      this.gmLog(`已设置 ${count} 个 flag`);
    });

    // Apply route
    document.getElementById('gm-apply-route')?.addEventListener('click', () => {
      const route = (document.getElementById('gm-route') as HTMLSelectElement)?.value || null;
      this.stats.manualLockRoute(route || null);
      this.updateStatsUI();
      this.gmLog(`路线已锁定为：${route || '无'}`);
    });

    // Trigger ending
    document.getElementById('gm-trigger-ending')?.addEventListener('click', async () => {
      const endingId = (document.getElementById('gm-ending') as HTMLSelectElement)?.value;
      if (!endingId) return;
      document.getElementById('gm-panel')?.classList.add('hidden');
      this.gmLog(`触发结局：${endingId}`);
      await this.triggerEnding(endingId);
    });

    // Trigger final (condition-based) ending
    document.getElementById('gm-trigger-final')?.addEventListener('click', async () => {
      document.getElementById('gm-panel')?.classList.add('hidden');
      const ending = this.story.determineEnding(this.stats);
      this.gmLog(`条件判定结局：${ending.id}`);
      await this.triggerEnding(ending.id);
    });

    // Unlock all CG (by setting all affinities to 100)
    document.getElementById('gm-unlock-cg')?.addEventListener('click', () => {
      const npcIds = ['zhou_nianan', 'lin_shiyu', 'shen_zhaolu'];
      for (const npcId of npcIds) {
        const memory = this.npcMemory.getMemory(npcId);
        if (memory?.albumMemories) {
          memory.albumMemories.forEach(m => {
            if (m.unlockCondition?.type === 'affinity') {
              m.unlockCondition.value = 0;
            }
          });
        }
      }
      this.gmLog('所有 CG 已解锁（解锁条件已清零）');
    });

    // Reset NPC memory
    document.getElementById('gm-reset-memory')?.addEventListener('click', () => {
      this.npcMemory.deserialize({});
      this.gmLog('所有 NPC 记忆已重置');
    });
  }

  private async triggerEnding(endingId: string): Promise<void> {
    const ending = this.story.getEnding(endingId);
    if (!ending) return;

    await this.fadeToBlack();
    if (ending.scene) {
      await this.playScene(ending.scene);
    }

    // ★ 结局CG展示：先展示CG，玩家点击后再显示结局文字
    if (ending.cg) {
      await this.showEndingCG(ending.cg, tData(ending.title));
    }

    // ★ 尝试用 LLM 生成个性化结局叙事
    let dynamicNarration: string | null = null;
    if (this.llmClient.isAvailable()) {
      this.showEndingGenerating(tData(ending.title), ending.cg);
      dynamicNarration = await this.generateDynamicEndingNarration(ending);
    }

    const finalDescription = dynamicNarration || tData(ending.description);
    this.showEndingScreen(tData(ending.title), finalDescription, ending.cg, !!dynamicNarration);
  }

  private async triggerFinalEnding(): Promise<void> {
    const ending = this.story.determineEnding(this.stats);
    await this.triggerEnding(ending.id);
  }

  // ===================== LLM 动态结局生成 =====================

  /**
   * 收集完整游戏状态快照，供 LLM 生成个性化结局叙事
   */
  private buildEndingStateSnapshot(): string {
    const s = this.stats.getStats();
    const flags = this.stats.getFlags();
    const lockedRoute = this.stats.getLockedRoute();
    const currentDay = this.time.getCurrentDay();
    const npcIds = ['zhou_nianan', 'lin_shiyu', 'shen_zhaolu'];

    const parts: string[] = [];

    // 基本数值
    if (isEnglish()) {
      parts.push(`## Player State (Day ${currentDay})`);
      parts.push(`- Academics: ${s.academics}/100`);
      parts.push(`- Exposure Risk: ${s.exposureRisk}/100`);
      parts.push(`- Self Identity: ${s.selfIdentity}/100`);
      parts.push(`- Locked Route: ${lockedRoute || 'None (multi-route)'}`);
    } else {
      parts.push(`## 玩家状态（第${currentDay}天）`);
      parts.push(`- 学业值：${s.academics}/100`);
      parts.push(`- 暴露风险：${s.exposureRisk}/100`);
      parts.push(`- 自我认同：${s.selfIdentity}/100`);
      parts.push(`- 锁定路线：${lockedRoute || '无（多线并行）'}`);
    }

    // 关键 flags
    const importantFlags = flags.filter(f =>
      f.startsWith('accepted_') || f.startsWith('confess_') ||
      f === 'truth_revealed' || f === 'brother_returned' ||
      f === 'supported_brother' || f === 'truth_path_C'
    );
    if (importantFlags.length > 0) {
      parts.push(isEnglish()
        ? `- Key story flags: ${importantFlags.join(', ')}`
        : `- 关键剧情标记：${importantFlags.join('、')}`);
    }

    // 每个 NPC 的状态摘要
    for (const npcId of npcIds) {
      const npc = this.npcManager.getConfig(npcId);
      if (!npc) continue;
      const npcName = tData(npc.profile.name);
      const affinity = this.stats.getAffinity(npcId);
      const rel = this.stats.getRelationshipLevel(npcId);
      const identity = this.getIdentityAwareness(npcId);

      parts.push(isEnglish()
        ? `\n## ${npcName} (Affinity: ${affinity}/100, Stage: ${rel.name})`
        : `\n## ${npcName}（好感度：${affinity}/100，关系阶段：${rel.name}）`);

      parts.push(isEnglish()
        ? `- Identity awareness: ${identity.knowsTruth ? 'Knows the truth' : 'Doesn\'t know'}`
        : `- 身份认知：${identity.knowsTruth ? '已知真相' : '不知道真相'}`);

      // NPC 对玩家的印象变化（游戏中新形成的）
      const gameRefs = this.npcMemory.getGameReflections(npcId);
      if (gameRefs.length > 0) {
        parts.push(isEnglish()
          ? `- Her feelings toward the player:`
          : `- 她对玩家的感受变化：`);
        gameRefs.forEach(r => {
          parts.push(`  · ${tData(r.summary)}`);
        });
      }

      // NPC 的关键事件记忆
      const memory = this.npcMemory.getMemory(npcId);
      if (memory && memory.events.length > 0) {
        const importantEvents = memory.events
          .filter(e => e.day > 0 && e.importance >= 0.5)
          .sort((a, b) => b.importance - a.importance)
          .slice(0, 8);
        if (importantEvents.length > 0) {
          parts.push(isEnglish()
            ? `- Key events between them:`
            : `- 她和玩家之间的关键事件：`);
          importantEvents.forEach(e => {
            parts.push(`  · [${isEnglish() ? 'Day' : '第'}${e.day}${isEnglish() ? '' : '天'}] ${tData(e.summary)}`);
          });
        }
      }

      // 最近的对话片段
      const recentDialogues = this.npcMemory.getRecentDialogueStrings(npcId, 6);
      if (recentDialogues.length > 0) {
        parts.push(isEnglish()
          ? `- Last conversation snippets:`
          : `- 最后的对话片段：`);
        recentDialogues.forEach(d => {
          parts.push(`  · ${d}`);
        });
      }
    }

    return parts.join('\n');
  }

  /**
   * 调用 LLM 生成个性化结局叙事
   * 返回 null 表示生成失败，应回退到静态描述
   */
  private async generateDynamicEndingNarration(ending: any): Promise<string | null> {
    if (!this.llmClient.isAvailable()) return null;

    const stateSnapshot = this.buildEndingStateSnapshot();
    const endingType = ending.type as string;
    const endingTitle = tData(ending.title);
    const baseDescription = tData(ending.description);
    const heroineId = ending.heroine;
    const heroineName = heroineId ? tData(this.npcManager.getConfig(heroineId)?.profile?.name || '') : '';

    let toneGuide: string;
    if (isEnglish()) {
      switch (endingType) {
        case 'true_end': toneGuide = 'Warm, moved, with relief and sweetness — like the last episode of a romance anime. The protagonist found himself and found love.'; break;
        case 'secret_end': toneGuide = 'Surprising yet fitting, with a sense of fate. A hidden reward for the player\'s exceptional choices.'; break;
        case 'good_end': toneGuide = 'Bittersweet with hope. They didn\'t fully reach each other, but there\'s a promise for the future.'; break;
        case 'normal_end': toneGuide = 'Calm with quiet growth. Not dramatic, but the protagonist changed.'; break;
        case 'bad_end': toneGuide = 'Heavy and reflective, but not hopeless. A consequence of choices that feels earned.'; break;
        default: toneGuide = 'Emotional and reflective.';
      }
    } else {
      switch (endingType) {
        case 'true_end': toneGuide = '温暖、感动、释然中带着甜蜜——像日系恋爱动画的最后一集。主角找到了自己，也找到了爱情。'; break;
        case 'secret_end': toneGuide = '意料之外、情理之中，有命运感。是对玩家出色选择的隐藏奖励。'; break;
        case 'good_end': toneGuide = '微微遗憾但有希望，像雨后的天空。他们没有完全走到一起，但留下了约定。'; break;
        case 'normal_end': toneGuide = '平淡中带着安静的成长。没有戏剧性，但主角变了。'; break;
        case 'bad_end': toneGuide = '沉重而有反思，但不绝望。是选择带来的后果，让人唏嘘。'; break;
        default: toneGuide = '富有情感和反思。';
      }
    }

    const prompt = isEnglish()
      ? `You are a skilled visual novel writer. Write a personalized ending narration for the game "Substitute Lover".

## Background
The player is Zhou Chengyi, who impersonated his twin brother Zhou Chengyuan at S City No. 1 High School for 30 days. The truth has now come out.

## Ending Framework
- Ending type: ${endingType}
- Ending title: ${endingTitle}
- Direction hint: ${baseDescription}
${heroineName ? `- Main heroine: ${heroineName}` : '- No specific heroine (multi-route or solo ending)'}

## Emotional Tone
${toneGuide}

## Complete Game State
${stateSnapshot}

## Writing Requirements
1. Write in SECOND PERSON ("you") perspective — the player is the protagonist
2. Write 500-800 words, divided into 4-6 paragraphs separated by blank lines
3. MUST reference specific events, conversations, and moments from the game state above — this is what makes it personal
4. Follow the ending direction hint but expand it into a full narrative with emotional depth
5. The last paragraph should be a poetic, memorable closing line
6. Do NOT fabricate events that didn't happen — only reference what's in the game state
7. Match the emotional tone described above
8. Write naturally like a novel, not like a game summary
9. **You MUST write in English**

Write the ending narration directly, no titles or labels:`
      : `你是一位优秀的视觉小说作家。请为游戏《替身恋人》写一段个性化的结局叙事。

## 背景
玩家是周承逸，在 S 市第一高中冒充双胞胎哥哥周承远度过了 30 天。现在真相已经揭开。

## 结局框架
- 结局类型：${endingType}
- 结局标题：${endingTitle}
- 方向提示：${baseDescription}
${heroineName ? `- 主要女主角：${heroineName}` : '- 无特定女主角（多线并行或个人结局）'}

## 情感基调
${toneGuide}

## 完整的游戏状态
${stateSnapshot}

## 写作要求
1. 使用第二人称（"你"）视角——玩家就是主角
2. 写 500-800 字，分成 4-6 个自然段，段落之间用空行分隔
3. 必须引用上面游戏状态中的具体事件、对话和细节——这是个性化的关键
4. 沿着结局方向提示展开，但要写成有情感深度的完整叙事
5. 最后一段要写一句有余韵的、能让人记住的收束语
6. 不要捏造游戏中没发生过的事件——只引用游戏状态中存在的内容
7. 匹配上面描述的情感基调
8. 像小说一样自然地写，不要像游戏总结报告

直接输出结局叙事，不要加标题或标签：`;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);

      const response = await Promise.race([
        this.llmClient.callLLMDirect(prompt),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 20000)
        )
      ]);

      clearTimeout(timeoutId);

      if (response && typeof response === 'string' && response.trim().length > 100) {
        console.log(`[Ending] LLM 生成了 ${response.trim().length} 字的动态结局叙事`);
        return response.trim();
      }
      console.warn('[Ending] LLM 返回内容过短，回退到静态描述');
      return null;
    } catch (e) {
      console.warn('[Ending] LLM 结局生成失败，回退到静态描述:', e);
      return null;
    }
  }

  // ===================== UI 更新 =====================

  private updateTimeUI(): void {
    const state = this.time.getState();
    this.timeDisplay.innerHTML = `
      <div class="time-info">
        <span class="day-badge">📅 ${t('time.dayLabel', { day: String(state.day), total: String(this.time.getTotalDays()) })}</span>
        <span class="dow-badge">${this.time.getDayOfWeekName()}</span>
        <span class="weather-badge">${this.time.getWeatherName()}</span>
        <span class="slot-badge">🕐 ${this.time.getSlotName()}</span>
        <span class="phase-badge">📌 ${this.time.getPhaseName()}</span>
      </div>
    `;
  }

  private updateStatsUI(): void {
    const s = this.stats.getStats();
    const lockedRoute = this.stats.getLockedRoute();
    const { cap, phase } = this.stats.getAffinityCap();
    
    // 生成路线锁定状态显示
    let routeStatusHtml = '';
    if (lockedRoute) {
      const routeNames: Record<string, { name: string; emoji: string }> = {
        'zhou_nianan': { name: t('npc.niananShort'), emoji: '💗' },
        'lin_shiyu': { name: t('npc.shiyuShort'), emoji: '💜' },
        'shen_zhaolu': { name: t('npc.zhaoluShort'), emoji: '💙' },
      };
      const route = routeNames[lockedRoute];
      if (route) {
        routeStatusHtml = `
          <div class="stat-route-lock" title="${isEnglish() ? 'Click 🔒 in menu to change' : '点击菜单栏🔒按钮可更改'}">
            <span class="route-lock-icon">🔒</span>
            <span class="route-lock-text">${t('route.routeLine', { emoji: route.emoji, name: route.name })}</span>
          </div>
        `;
      }
    }

    // ★ 生成好感度条的样式（显示阶段上限）
    const getAffinityBarStyle = (value: number) => {
      // 实际值占满条的百分比（相对于100）
      const fillWidth = value;
      // 上限标记位置
      const capPosition = cap;
      return { fillWidth, capPosition };
    };

    const shiyuBar = getAffinityBarStyle(s.affinityShiyu);
    const niananBar = getAffinityBarStyle(s.affinityNianan);
    const zhaoluBar = getAffinityBarStyle(s.affinityZhaolu);

    this.statusPanel.innerHTML = `
      <div class="stats-grid">
        ${routeStatusHtml}
        <div class="stat-item" title="${t('stats.academicsTitle')}">
          <span class="stat-label">${t('stats.academicsIcon')}</span>
          <div class="stat-bar"><div class="stat-fill academics" style="width:${s.academics}%"></div></div>
          <span class="stat-value">${s.academics}</span>
        </div>
        <div class="stat-item" title="${this.stats.isStatFrozen('exposureRisk') ? t('stats.exposureRevealedTitle') : t('stats.exposureTitle')}">
          <span class="stat-label">${this.stats.isStatFrozen('exposureRisk') ? t('stats.revealed') : t('stats.exposureIcon')}</span>
          <div class="stat-bar"><div class="stat-fill exposure" style="width:${s.exposureRisk}%;${this.stats.isStatFrozen('exposureRisk') ? 'opacity:0.5' : ''}"></div></div>
          <span class="stat-value">${this.stats.isStatFrozen('exposureRisk') ? '—' : s.exposureRisk}</span>
        </div>
        <div class="stat-item" title="${t('stats.selfTitle')}">
          <span class="stat-label">${t('stats.selfIcon')}</span>
          <div class="stat-bar"><div class="stat-fill self-identity" style="width:${s.selfIdentity}%"></div></div>
          <span class="stat-value">${s.selfIdentity}</span>
        </div>
        <div class="stat-divider"></div>
        ${cap < 100 ? `<div class="affinity-cap-hint" title="${t('stats.capHint', { phase, cap: String(cap) })}">
          💕 ${t('stats.affinityCap')}: ${cap} (${phase})
        </div>` : `<div class="affinity-cap-hint" title="${phase}">
          💕 ${t('stats.affinityCap')}: ${cap} (${phase})
        </div>`}
        <div class="stat-item affinity-item${lockedRoute === 'lin_shiyu' ? ' route-active' : ''}${s.affinityShiyu >= cap && cap < 100 ? ' at-cap' : ''}" title="${s.affinityShiyu >= cap && cap < 100 ? t('stats.atCap') : ''}">
          <span class="stat-label">${t('stats.shiyuIcon')}</span>
          <div class="stat-bar affinity-bar">
            <div class="stat-fill affinity-shiyu" style="width:${shiyuBar.fillWidth}%"></div>
            ${cap < 100 ? `<div class="affinity-cap-marker" style="left:${shiyuBar.capPosition}%"></div>` : ''}
          </div>
          <span class="stat-value">${s.affinityShiyu}${s.affinityShiyu >= cap && cap < 100 ? '🔒' : ''}</span>
        </div>
        <div class="stat-item affinity-item${lockedRoute === 'zhou_nianan' ? ' route-active' : ''}${s.affinityNianan >= cap && cap < 100 ? ' at-cap' : ''}" title="${s.affinityNianan >= cap && cap < 100 ? t('stats.atCap') : ''}">
          <span class="stat-label">${t('stats.niananIcon')}</span>
          <div class="stat-bar affinity-bar">
            <div class="stat-fill affinity-nianan" style="width:${niananBar.fillWidth}%"></div>
            ${cap < 100 ? `<div class="affinity-cap-marker" style="left:${niananBar.capPosition}%"></div>` : ''}
          </div>
          <span class="stat-value">${s.affinityNianan}${s.affinityNianan >= cap && cap < 100 ? '🔒' : ''}</span>
        </div>
        <div class="stat-item affinity-item${lockedRoute === 'shen_zhaolu' ? ' route-active' : ''}${s.affinityZhaolu >= cap && cap < 100 ? ' at-cap' : ''}" title="${s.affinityZhaolu >= cap && cap < 100 ? t('stats.atCap') : ''}">
          <span class="stat-label">${t('stats.zhaoluIcon')}</span>
          <div class="stat-bar affinity-bar">
            <div class="stat-fill affinity-zhaolu" style="width:${zhaoluBar.fillWidth}%"></div>
            ${cap < 100 ? `<div class="affinity-cap-marker" style="left:${zhaoluBar.capPosition}%"></div>` : ''}
          </div>
          <span class="stat-value">${s.affinityZhaolu}${s.affinityZhaolu >= cap && cap < 100 ? '🔒' : ''}</span>
        </div>
      </div>
    `;
  }

  private updateNpcStatusUI(npcId: string): void {
    const npc = this.npcManager.getConfig(npcId);
    if (!npc) return;
    const aff = this.stats.getAffinity(npcId);
    const rel = this.stats.getRelationshipLevel(npcId);
    const nameEl = document.getElementById('npc-display-name');
    const relEl = document.getElementById('npc-relationship');
    if (nameEl) nameEl.textContent = `${tData(npc.profile.name)} — ${tData(npc.profile.title)}`;
    if (relEl) relEl.textContent = `${rel.emoji} ${rel.name} (${aff}/100)`;
  }

  // ===================== 角色立绘 =====================

  private showCharacter(npcId: string, expression: string = 'neutral'): void {
    // ★ CG模式下不显示角色立绘，避免立绘叠加在CG上
    if (this.isCGActive) {
      return;
    }
    
    // 使用相对路径，兼容 VAG 引擎的代理路径
    const path = `assets/characters/${npcId}/${expression}.png`;
    this.characterSprite.onerror = () => {
      if (expression !== 'neutral') {
        this.showCharacter(npcId, 'neutral');
      } else {
        this.characterLayer.style.display = 'none';
      }
    };
    this.characterSprite.src = path;
    this.characterLayer.style.display = 'flex';
  }

  private hideCharacter(): void {
    this.characterLayer.style.display = 'none';
  }

  // ===================== 背景 =====================

  private setBackground(locationId: string): void {
    const loc = gameConfig.locations.find(l => l.id === locationId);
    if (loc) {
      const bgImg = document.getElementById('bg-img') as HTMLImageElement;
      if (bgImg) {
        // 使用相对路径，兼容 VAG 引擎的代理路径
        bgImg.src = `assets/backgrounds/${loc.background}`;
      }
    }
  }

  private getCurrentLocationName(): string {
    return this.getLocationName(this.currentLocationId);
  }

  private getLocationName(locationId: string): string {
    const loc = gameConfig.locations.find(l => l.id === locationId);
    return t('locations.' + locationId) || loc?.name || t('locations.school');
  }

  // ===================== 特效 =====================

  private showStatChanges(
    changes: Record<string, number> | object, 
    expectedChanges?: Record<string, number>,
    cappedNpcs?: string[]
  ): void {
    const { cap, phase } = this.stats.getAffinityCap();
    
    const truthRevealed = this.stats.hasFlag('truth_revealed');
    for (const [key, val] of Object.entries(changes)) {
      if (val === 0 || key === 'behaviorIndex') continue;
      // ★ 真相揭露后不显示暴露值变化通知
      if (truthRevealed && key === 'exposureRisk') continue;
      const names: Record<string, string> = {
        academics: t('stats.academicsIcon'), exposureRisk: t('stats.exposureIcon'),
        selfIdentity: t('stats.selfIcon'), affinityShiyu: t('stats.shiyuIcon'), affinityNianan: t('stats.niananIcon'), affinityZhaolu: t('stats.zhaoluIcon'),
      };
      if (names[key]) {
        // ★ 检查是否因为达到上下限而被截断
        const expected = expectedChanges?.[key];
        let suffix = '';
        if (expected !== undefined && Math.abs(val) < Math.abs(expected)) {
          // ★ 好感度属性检查是否是阶段上限
          if (key.startsWith('affinity') && val > 0) {
            suffix = t('stats.phaseCapReached', { phase, cap: String(cap) });
          } else {
            suffix = val < 0 ? t('stats.reachedLower') : t('stats.reachedUpper');
          }
        }
        this.showNotification(`${names[key]} ${val > 0 ? '+' : ''}${val}${suffix}`);
      }
    }
    
    // ★ 如果有角色达到阶段上限，显示额外提示（上限100时不提示，因为已经是最高了）
    if (cappedNpcs && cappedNpcs.length > 0 && cap < 100) {
      const npcNames = cappedNpcs.map(id => this.npcManager.getName(id)).join('、');
      this.showNotification(t('stats.capReachedHint', { names: npcNames, phase, cap: String(cap) }));
    }
  }

  private notifQueue: string[] = [];
  private notifShowing = false;

  private showNotification(msg: string): void {
    this.notifQueue.push(msg);
    if (!this.notifShowing) this.processNotifQueue();
  }

  private async processNotifQueue(): Promise<void> {
    this.notifShowing = true;
    let yOffset = 0;
    // 一次最多同时显示的通知数（错开位置）
    while (this.notifQueue.length > 0) {
      const msg = this.notifQueue.shift()!;
      const el = document.createElement('div');
      el.className = 'float-notification';
      el.style.top = `${40 + yOffset * 50}%`;
      el.textContent = msg;
      document.body.appendChild(el);
      yOffset++;
      if (yOffset > 3) yOffset = 0;
      setTimeout(() => el.remove(), 2200);
      await this.delay(400); // 每条间隔400ms依次出现
    }
    this.notifShowing = false;
  }

  private applyAffinityChange(npcId: string, change: number): void {
    // 记录变化前的好感度
    const oldAffinity = this.stats.getAffinity(npcId);
    
    const key = npcId === 'lin_shiyu' ? 'affinityShiyu'
      : npcId === 'zhou_nianan' ? 'affinityNianan' : 'affinityZhaolu';
    this.stats.applyChanges({ [key]: change });
    
    if (change !== 0) {
      this.showNotification(change > 0 ? `+${change} 💕` : `${change} 💔`);
    }

    // ★ 实时更新 UI（修复好感度不实时更新的 bug）
    this.updateStatsUI();
    if (this.currentNpcId === npcId) {
      this.updateNpcStatusUI(npcId);
    }

    // ★ 检查是否解锁了新记忆
    if (change > 0) {
      const newAffinity = this.stats.getAffinity(npcId);
      this.checkMemoryUnlock(npcId, oldAffinity, newAffinity);
    }
  }

  /**
   * ★ 检查是否触发主动分享记忆的场景
   * 条件：高好感度 + 特定时间（晚上）+ 特定地点（河边、天台等）+ 有未分享的高级记忆
   */
  private async checkMemoryShareTrigger(npcId: string, npcName: string, config: FreeDialogueConfig): Promise<boolean> {
    const affinity = this.stats.getAffinity(npcId);
    const state = this.time.getState();
    const location = this.currentLocationId;
    
    // 条件1：好感度足够高（至少60）
    if (affinity < 60) return false;
    
    // 条件2：晚上时段更容易触发
    const isEvening = state.slot === 'evening';
    
    // 条件3：特定地点更容易触发
    const romanticLocations = ['riverside', 'rooftop', 'cafe', 'library'];
    const isRomanticLocation = romanticLocations.includes(location);
    
    // 条件4：随机概率（晚上+浪漫地点=30%，其他=10%）
    const triggerChance = (isEvening && isRomanticLocation) ? 0.3 : (isEvening || isRomanticLocation) ? 0.15 : 0.05;
    if (Math.random() > triggerChance) return false;
    
    // 条件5：找到一个刚好解锁但还没"分享"过的记忆
    const albumStatus = this.npcMemory.getAlbumStatus(npcId, affinity);
    const unlockedMemories = albumStatus.memories.filter(m => m.unlocked);
    
    // 检查是否有适合分享的记忆（好感度刚好达到或略超过解锁条件）
    const shareableMemory = unlockedMemories.find(m => {
      if (m.unlockCondition.type !== 'affinity') return false;
      const threshold = m.unlockCondition.value as number;
      // 好感度在解锁阈值附近（±10）的记忆更容易被分享
      return affinity >= threshold && affinity <= threshold + 15;
    });
    
    if (!shareableMemory) return false;
    
    // 触发记忆分享场景
    await this.playMemoryShareScene(npcId, npcName, shareableMemory);
    return true;
  }

  /**
   * ★ 播放角色主动分享记忆的场景
   * 改为：简短对话引入 → 全屏记忆卡片展示 → 解锁动画
   */
  private async playMemoryShareScene(npcId: string, npcName: string, memory: any): Promise<void> {
    this.enterSceneMode();
    
    // 角色简短开口（只说一句引入语）
    const openingLine: Record<string, string> = {
      zhou_nianan: t('memoryShare.nianan'),
      lin_shiyu: t('memoryShare.shiyu'),
      shen_zhaolu: t('memoryShare.zhaolu'),
    };

    const line = openingLine[npcId] || openingLine.zhou_nianan;
    await this.showDialogue(npcName, line, npcId);

    this.exitSceneMode();

    // ★ 直接用全屏记忆卡片展示，而不是用对话框逐段显示
    await this.showMemoryShareCard(npcId, npcName, memory);
    
    // 好感度提升
    this.applyAffinityChange(npcId, 5);
  }

  /**
   * ★ 全屏展示记忆分享卡片（替代原来的对话框逐段显示）
   */
  private showMemoryShareCard(npcId: string, npcName: string, memory: any): Promise<void> {
    return new Promise((resolve) => {
      const profile = this.npcMemory.getProfile(npcId);
      const overlay = document.createElement('div');
      overlay.className = 'memory-share-overlay';
      
      const memTitle = tData(memory.title);
      const memFullText = tData(memory.fullText);
      const cgHtml = memory.cg 
        ? `<div class="memory-share-cg"><img src="assets/cg/${memory.cg}" alt="${memTitle}" /></div>`
        : '';
      
      // 截取摘要（不超过120字）
      const summary = memory.summary || (memFullText ? memFullText.substring(0, 120) + '...' : '');
      
      overlay.innerHTML = `
        <div class="memory-share-card">
          ${cgHtml}
          <div class="memory-share-badge">${t('album.newMemoryBadge')}</div>
          <div class="memory-share-npc">${tData(profile?.name) || npcName}</div>
          <div class="memory-share-title">${memTitle}</div>
          <div class="memory-share-summary">${summary}</div>
          <div class="memory-share-hint">${t('dialogue.clickContinue')}</div>
        </div>
      `;
      
      document.body.appendChild(overlay);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => overlay.classList.add('visible'));
      });
      
      overlay.addEventListener('click', () => {
        overlay.classList.remove('visible');
        overlay.classList.add('fading-out');
        setTimeout(() => {
          overlay.remove();
          resolve();
        }, 600);
      }, { once: true });
    });
  }

  /**
   * ★ 检查是否解锁了新记忆
   */
  private checkMemoryUnlock(npcId: string, oldAffinity: number, newAffinity: number): void {
    const albumMemories = this.npcMemory.getAlbumMemories(npcId);
    const profile = this.npcMemory.getProfile(npcId);
    
    for (const memory of albumMemories) {
      if (memory.unlockCondition.type === 'affinity') {
        const threshold = memory.unlockCondition.value as number;
        // 如果之前没解锁，现在解锁了
        if (oldAffinity < threshold && newAffinity >= threshold) {
          // 延迟显示解锁动画，避免打断当前对话
          setTimeout(() => {
            this.showMemoryUnlockAnimation(npcId, memory.id);
          }, 500);
          
          // 只显示第一个新解锁的记忆
          break;
        }
      }
    }
  }

  // ===================== 一天结束 =====================

  /**
   * ★ 时段过渡——在剧情和行动面板之间加入过渡
   */
  private async showSlotTransition(slot: string, day: number, hadEvent: boolean): Promise<void> {
    const slotName = slot === 'afternoon' ? t('transition.slotAfternoon') : t('transition.slotEvening');
    const phase = this.time.getPhaseName();

    // 内心过渡独白（根据阶段和状态变化）
    const innerThoughts = this.getSlotTransitionText(slot, day, phase, hadEvent);

    this.enterSceneMode();
    this.hideCharacter();

    // 时段小标题
    this.dialogueName.textContent = '';
    this.dialogueName.style.display = 'none';
    this.dialogueText.innerHTML = `<span style="color:#ffd700;font-size:18px;font-weight:600">${t('dialogue.freeAction', { slot: slotName })}</span>`;
    this.dialogueBox.classList.remove('hidden');
    this.dialogueIndicator.style.display = 'none';
    await this.delay(1200);

    // 内心独白过渡
    if (innerThoughts) {
      this.dialogueName.textContent = t('dialogue.innerMonologue');
      this.dialogueName.style.display = 'block';
      this.dialogueName.classList.add('inner-monologue');
      await this.typeText(innerThoughts, 25);
      this.dialogueIndicator.style.display = 'block';
      await this.waitForClick();
      this.dialogueName.classList.remove('inner-monologue');
    }

    this.exitSceneMode();
  }

  /**
   * ★ 停课期间的提示——替代行动选择
   */
  private async showSuspensionNotice(day: number, slot: string): Promise<void> {
    this.enterSceneMode();
    this.hideCharacter();
    await this.transitionToLocation('dorm');

    const slotLabel = slot === 'afternoon' ? t('transition.suspensionAfternoon') : t('transition.suspensionEvening');
    
    // 根据天数和时段给出不同的内心独白
    const notices: Record<number, Record<string, string[]>> = {
      25: {
        afternoon: [
          t('suspension.d25_afternoon_1'),
          t('suspension.d25_afternoon_2'),
          t('suspension.d25_afternoon_3'),
        ],
        evening: [
          t('suspension.d25_evening_1'),
          t('suspension.d25_evening_2'),
          t('suspension.d25_evening_3'),
        ],
      },
      26: {
        afternoon: [
          t('suspension.d26_afternoon_1'),
          t('suspension.d26_afternoon_2'),
          t('suspension.d26_afternoon_3'),
        ],
        evening: [
          t('suspension.d26_evening_1'),
          t('suspension.d26_evening_2'),
          t('suspension.d26_evening_3'),
        ],
      },
      27: {
        afternoon: [
          t('suspension.d27_afternoon_1'),
          t('suspension.d27_afternoon_2'),
          t('suspension.d27_afternoon_3'),
        ],
        evening: [
          t('suspension.d27_evening_1'),
          t('suspension.d27_evening_2'),
          t('suspension.d27_evening_3'),
        ],
      },
    };

    const dayNotices = notices[day]?.[slot] || [t('transition.suspensionDefault')];

    this.dialogueName.textContent = '';
    this.dialogueName.style.display = 'none';
    this.dialogueText.innerHTML = `<span style="color:#ff9999;font-size:16px;font-weight:600">${t('transition.dormSuspension', { slot: slotLabel })}</span>`;
    this.dialogueBox.classList.remove('hidden');
    this.dialogueIndicator.style.display = 'none';
    await this.delay(1500);

    // 播放内心独白
    this.dialogueName.textContent = t('dialogue.innerMonologue');
    this.dialogueName.style.display = 'block';
    this.dialogueName.classList.add('inner-monologue');

    for (const text of dayNotices) {
      await this.typeText(text, 25);
      this.dialogueIndicator.style.display = 'block';
      await this.waitForClick();
    }

    this.dialogueName.classList.remove('inner-monologue');
    this.exitSceneMode();
  }

  private getSlotTransitionText(slot: string, day: number, phase: string, hadEvent: boolean): string {
    const academics = this.stats.getStat('academics');
    const truthRevealed = this.stats.hasFlag('truth_revealed');

    // ★ 真相揭露后：使用专属的过渡独白
    if (truthRevealed) {
      const postTruthTexts = [
        t('transition.postTruth1'),
        t('transition.postTruth2'),
        t('transition.postTruth3'),
        t('transition.postTruth4'),
        t('transition.postTruth5'),
      ];
      return postTruthTexts[Math.floor(Math.random() * postTruthTexts.length)];
    }

    const risk = this.stats.getStat('exposureRisk');

    // 根据当前状态给出不同的内心独白
    if (day <= 5 && academics < 45) {
      return t('transition.academicsLow');
    }
    if (day <= 5 && academics >= 55) {
      return t('transition.academicsOk');
    }
    if (risk >= 60) {
      return t('transition.riskHigh');
    }
    if (risk >= 35) {
      return t('transition.riskMid');
    }
    if (hadEvent && slot === 'afternoon') {
      return t('transition.afterEvent');
    }
    if (slot === 'evening') {
      return t('transition.eveningStart');
    }

    const random = [
      t('transition.random1'),
      t('transition.random2'),
      t('transition.random3'),
    ];
    return random[Math.floor(Math.random() * random.length)];
  }

  private async showDayStart(eventLocation?: string): Promise<void> {
    const state = this.time.getState();
    // ★ 新的一天：黑屏 → 日期卡 → 切换到目标场景 → 淡出
    // 如果有剧情事件，直接切到事件地点；否则切到教室
    await this.fadeOut();
    this.setBackground('schoolpath');
    await this.showDateCard(state.day);
    const targetLocation = eventLocation || 'classroom';
    this.setBackground(targetLocation);
    this.currentLocationId = targetLocation;
    await this.fadeIn();
  }

  private async endDay(): Promise<void> {
    const day = this.time.getCurrentDay();
    const alerts = this.stats.dailySettlement(day);

    // ★ 结算后立刻刷新UI，保证面板数值和提示一致
    this.updateStatsUI();

    // 显示每日结算警告
    if (alerts.length > 0) {
      this.enterSceneMode();
      this.hideCharacter();
      await this.showNarration(t('transition.endOfDay') + '\n\n' + alerts.join('\n'));
      this.exitSceneMode();
    }

    // ★ 生成NPC每日反思（在后台异步执行，不阻塞游戏流程）
    this.generateDailyReflections(day);

    // 清理UI状态
    this.hideCharacter();
    this.hideAISuggestions();
    this.dialogueText.textContent = '';
    this.dialogueName.textContent = '';
    this.currentNpcId = null;
    await this.fadeOut();
    this.autosave();
    await this.fadeIn();
  }

  /**
   * 生成所有NPC的每日反思
   */
  private async generateDailyReflections(day: number): Promise<void> {
    // 检查 LLM 是否可用
    const config = this.llmClient.getConfig();
    if (!config.apiKey || config.provider === 'none') {
      console.log('💭 LLM 未配置，跳过每日反思生成');
      return;
    }

    const npcIds = ['zhou_nianan', 'lin_shiyu', 'shen_zhaolu'];
    
    for (const npcId of npcIds) {
      // 只为有互动的NPC生成反思
      const affinity = this.stats.getAffinity(npcId);
      if (affinity <= 5) continue; // 好感度太低，说明没什么互动

      try {
        const reflection = await this.npcMemory.generateDailyReflection(
          npcId,
          day,
          this.llmClient
        );
        
        if (reflection) {
          const profile = this.npcMemory.getProfile(npcId);
          // 显示一个小提示（可选）
          // this.showNotification(`💭 ${profile?.name || npcId} 记录了今天的感受`);
        }
      } catch (error) {
        console.error(`生成 ${npcId} 的每日反思失败:`, error);
      }
    }
  }

  /**
   * 带转场效果地跳转到某个地点
   */
  private async transitionToLocation(locationId: string): Promise<void> {
    if (locationId === this.currentLocationId) return;
    await this.fadeOut();           // 先遮黑
    this.setBackground(locationId); // 黑屏时换图
    this.currentLocationId = locationId;
    await this.fadeIn();            // 露出新场景
  }

  private async showDateCard(day: number): Promise<void> {
    const card = document.getElementById('date-card')!;
    const dayLabel = document.getElementById('date-card-day-label')!;
    const dayText = document.getElementById('date-card-text')!;
    dayLabel.textContent = t('time.dayCardLabel', { day: String(day) });
    dayText.textContent = `${this.time.getDayOfWeekName()} · ${this.time.getWeatherName()} · ${this.time.getPhaseName()}`;
    card.classList.add('active');
    await this.delay(2000);
    card.classList.remove('active');
    await this.delay(500);
  }

  /** 淡入黑屏（遮住画面） */
  private async fadeOut(): Promise<void> {
    this.transitionOverlay.classList.add('active');
    await this.delay(650); // ★ 等待 CSS transition 0.6s 完成后再操作
  }

  /** 从黑屏淡出（露出画面） */
  private async fadeIn(): Promise<void> {
    this.transitionOverlay.classList.remove('active');
    await this.delay(650); // ★ 等待淡出动画完成
  }

  /** 快速闪黑（兼容旧调用） */
  private async fadeToBlack(): Promise<void> {
    await this.fadeOut();
    await this.fadeIn();
  }

  private async showDialogueNoWait(name: string, text: string, npcId?: string, expression?: string): Promise<void> {
    this.dialogueName.textContent = name;
    this.dialogueName.style.display = 'block';
    this.dialogueBox.classList.remove('hidden');
    
    // ★ 【修复】TTS 和打字机同时开始
    if (npcId) {
      // ★ 【修复】重置序列，防止上一轮对话的失败序号阻塞后续播放
      this.tts.resetSequence();
      this.tts.speakAsync(text, npcId, expression);
    }
    
    await this.typeText(text, 25);
  }

  /**
   * 根据NPC性格、好感度、今天互动次数、当前地点生成上下文问候
   */
  /**
   * ★ 获取当前游戏天数的特殊日期描述
   * 让 LLM 知道今天有什么特殊含义，避免日期混淆
   */
  private getSpecialDayInfo(day: number): string {
    // 根据 main_events.json 中的事件定义，映射每天的特殊含义
    const specialDays: Record<number, string> = isEnglish() ? {
      1: "Today is the first day the protagonist (Zhou Chengyi) impersonates his brother Zhou Chengyuan at school.",
      5: "Today is the midterm exam.",
      6: "Icebreak phase begins; everyone is more relaxed after exams.",
      8: "Today is the weekend.",
      9: "★ Today is the protagonist and his twin brother's birthday! The class celebrated 'Zhou Chengyuan's' birthday; Nianan baked a chocolate cake.",
      14: "Deepening phase begins; feelings grow stronger.",
      20: "Today is the final exam.",
      21: "Decision phase begins; everything must come to a conclusion.",
      22: "Nianan may confess to the protagonist today (if affinity is high enough).",
      23: "Shiyu may express feelings today.",
      24: "Zhaolu may have an important emotional expression today.",
      25: "The truth begins to spread; tension rises.",
      29: "Brother Zhou Chengyuan is about to return.",
      30: "The last day; ending divergence.",
    } : {
      1: '今天是主角（周承逸）冒充哥哥周承远的第一天，刚到学校。',
      5: '今天是期中考试日。',
      6: '破冰期开始，考试结束后大家都轻松了不少。',
      8: '今天是周末。',
      9: '★ 今天是主角和哥哥（双胞胎）的生日！全班同学在教室里给"周承远"庆祝了生日，念安亲手做了巧克力蛋糕。',
      14: '深入期/心动期开始，感情在加深。',
      20: '今天是期末考试日。',
      21: '抉择期开始，一切都到了该有答案的时候。',
      22: '今天念安可能会向主角告白（如果好感度足够的话）。',
      23: '今天诗韵可能会向主角表白心意。',
      24: '今天朝露可能会有重要的情感表达。',
      25: '真相开始扩散，局势紧张。',
      29: '哥哥周承远即将归来。',
      30: '最后一天，结局分歧。',
    };

    // ★ 根据已发生的flag补充更精确的今日事件描述
    const flagHints: string[] = [];
    if (this.stats.hasFlag('accepted_nianan')) flagHints.push(isEnglish() ? 'Nianan confessed today; the protagonist accepted.' : '念安今天向主角告白了，主角接受了她的心意。');
    if (this.stats.hasFlag('rejected_nianan')) flagHints.push(isEnglish() ? 'Nianan confessed today; the protagonist rejected her.' : '念安今天向主角告白了，但主角拒绝了她。');
    if (this.stats.hasFlag('confess_to_nianan')) flagHints.push(isEnglish() ? 'The protagonist confessed the substitute truth to Nianan today.' : '主角今天向念安坦白了替身的真相。');
    if (this.stats.hasFlag('accepted_shiyu')) flagHints.push(isEnglish() ? 'Shiyu confessed today; the protagonist accepted.' : '诗韵今天向主角表白了，主角接受了。');
    if (this.stats.hasFlag('shiyu_rejected')) flagHints.push(isEnglish() ? 'Shiyu confessed today; the protagonist rejected her.' : '诗韵今天表白了，但主角拒绝了。');
    if (this.stats.hasFlag('confessed_to_shiyu')) flagHints.push(isEnglish() ? 'The protagonist confessed the substitute truth to Shiyu today.' : '主角今天向诗韵坦白了替身的真相。');
    if (this.stats.hasFlag('accepted_zhaolu')) flagHints.push(isEnglish() ? 'Zhaolu and the protagonist confirmed their feelings today.' : '朝露今天和主角确认了心意。');
    if (this.stats.hasFlag('truth_revealed')) flagHints.push(isEnglish() ? "The protagonist's substitute identity is now known by everyone." : '主角的替身身份已经被所有人知道了。');

    if (flagHints.length > 0) {
      return (specialDays[day] || '') + (isEnglish() ? '\n★ Important: ' : '\n★ 重要：') + flagHints.join(' ');
    }

    return specialDays[day] || '';
  }

  /**
   * ★ 判断某个NPC是否已经知道玩家的替身身份
   * 返回身份认知状态，用于调整所有对话prompt
   */
  private getIdentityAwareness(npcId: string): {
    knowsTruth: boolean;       // 是否已知真相
    suspicionLevel: 'none' | 'slight' | 'suspicious' | 'confirmed'; // 怀疑程度
    promptHint: string;        // 给LLM的身份认知提示
    callName: string;          // 称呼（知道真相后叫"承逸"，否则叫"承远"）
  } {
    const exposureRisk = this.stats.getStat('exposureRisk');
    const currentDay = this.time.getCurrentDay();

    // ★ 全局真相状态：truth_revealed flag 由 Day25 三条路径之一设置
    // Path A: 玩家曾向某个NPC坦白 → 消息泄露
    // Path B: 暴露风险过高 → 被动曝光
    // Path C: 朝露调查揭露 → 校报发表
    const truthRevealed = this.stats.hasFlag('truth_revealed');
    const truthPathC = this.stats.hasFlag('truth_path_C'); // 朝露揭露路径

    // ========== 念安 ==========
    if (npcId === 'zhou_nianan') {
      // 情况1: Day22 玩家主动向念安坦白
      if (this.stats.hasFlag('confess_to_nianan')) {
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Chengyi' : '承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You already know he is not Zhou Chengyuan, but his twin brother Zhou Chengyi.
- On Day22, he confessed the truth about being a stand-in when you confessed your feelings
- You were shocked and hurt, but ultimately chose to accept him
- You now call him "Chengyi" instead of "Chengyuan"
- Your relationship is built on truth, but it's still complicated
- You might feel tender and worried about him, or occasionally feel wronged by the deception
${truthRevealed ? '- The truth has now spread across campus, he was suspended, you are very worried about him' : '- Only you know this secret for now'}`
            : `【关键】你已经知道他不是周承远，而是他的双胞胎弟弟周承逸。
- Day22 他在你告白时向你坦白了替身的真相
- 你经历了震惊、难过，但最终选择接受他
- 你现在叫他"承逸"，不再叫"承远"
- 你们之间的关系建立在真实之上，但仍然复杂
- 你可能会心疼他、担心他，也可能偶尔因为被欺骗而感到委屈
${truthRevealed ? '- 现在真相已经传遍了全校，他被停课了，你很担心他' : '- 目前只有你知道这个秘密'}`,
        };
      }
      // 情况2: Day25 真相公开后念安才知道
      if (truthRevealed) {
        const howSheKnew = isEnglish()
          ? (truthPathC
            ? 'You learned from Shen Zhaolu\'s school newspaper investigation report—documented evidence, irrefutable'
            : 'You learned from classmates\' gossip—the news spread like wildfire across campus')
          : (truthPathC
            ? '你是从沈朝露发表的校报调查报告中知道的——白纸黑字，证据确凿'
            : '你是从同学们的议论中知道的——消息像野火一样传遍了全校');
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Chengyi' : '承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You now know he is not Zhou Chengyuan, but the stand-in Zhou Chengyi.
- ${howSheKnew}
- He didn't tell you himself, which makes it even more heartbreaking
- The "Zhou Chengyuan" you secretly loved for six years was never him—but the person who was kind to you all this time truly was him
- Your emotions are deeply conflicted: anger, grievance, heartbreak, yet you can't let go of this gentle person
- You might call him "Chengyi" or not know what to call him
${truthRevealed ? '- He was suspended, you are worried but don\'t know if you should go see him' : ''}`
            : `【关键】你知道了他不是周承远，而是替身周承逸。
- ${howSheKnew}
- 他没有亲口告诉你，这让你更加心碎
- 你暗恋了六年的"周承远"根本不是他——但这段时间对你好的人确实是他
- 你的情感非常矛盾：愤怒、委屈、心碎，但又放不下这个温柔的人
- 你可能叫他"承逸"或者不知道该怎么称呼他
${truthRevealed ? '- 他被停课了，你很担心但又不知道该不该去看他' : ''}`,
        };
      }
    }

    // ========== 诗韵 ==========
    if (npcId === 'lin_shiyu') {
      // 情况1: Day23 玩家主动向诗韵坦白
      if (this.stats.hasFlag('confessed_to_shiyu')) {
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Chengyi' : '承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You already know he is not Zhou Chengyuan, but his twin brother Zhou Chengyi.
- On Day23, he confessed the truth when you pressed him
- You actually suspected it early on—that cold genius couldn't have suddenly become so gentle
- You actually think "who he is now" is more real than the cold Zhou Chengyuan
- You now call him "Chengyi" or "Zhou Chengyi"
- The person you like is the one in front of you, not the shell of that genius
${truthRevealed ? '- The truth has spread across campus, but you already knew, you care more about his situation' : '- Only you and he know this secret for now'}`
            : `【关键】你已经知道他不是周承远，而是他的双胞胎弟弟周承逸。
- Day23 他在你追问时向你坦白了真相
- 你其实早有怀疑——那个冷漠的天才不可能突然变得这么温柔
- 你反而觉得"现在的他"比冷漠的周承远更真实
- 你现在叫他"承逸"或"周承逸"
- 你喜欢的是眼前这个人，不是那个天才的壳
${truthRevealed ? '- 现在真相传遍了全校，但你早就知道了，你更关心他的处境' : '- 目前只有你和他知道这个秘密'}`,
        };
      }
      // 情况2: Day25 真相公开后诗韵才知道
      if (truthRevealed) {
        const howSheKnew = isEnglish()
          ? (truthPathC
            ? 'You learned from Shen Zhaolu\'s school newspaper investigation report—detailed evidence you cannot refute'
            : 'You learned from classmates\' gossip in the classroom')
          : (truthPathC
            ? '你是从沈朝露发表的校报调查报告中知道的——详细的证据让你无法反驳'
            : '你是在教室里从同学们的议论中知道的');
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Zhou Chengyi' : '周承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You now know he is not Zhou Chengyuan, but the stand-in Zhou Chengyi.
- ${howSheKnew}
- You feel deceived—you always treated him as an academic rival, but he's not that genius at all
- But you're also reflecting: were those days studying together, his gentleness and earnestness, real?
- Your pride won't let you admit your feelings, but your heart is conflicted
- You call him "Zhou Chengyi" with a cold tone but complex emotions
${truthRevealed ? '- He was suspended, you say "serves him right" but secretly keep track of his situation' : ''}`
            : `【关键】你知道了他不是周承远，而是替身周承逸。
- ${howSheKnew}
- 你感到被愚弄——你一直把他当作学术对手，结果他根本不是那个天才
- 但你也在反思：那些一起学习的日子、他的温柔和认真，是真实的吗？
- 你的骄傲让你不愿意承认自己的感情，但内心很复杂
- 你叫他"周承逸"，语气冷淡但带着复杂的情绪
${truthRevealed ? '- 他被停课了，你嘴上说"活该"，但其实在偷偷关注他的情况' : ''}`,
        };
      }
    }

    // ========== 朝露 ==========
    if (npcId === 'shen_zhaolu') {
      // 情况1: Day24 朝露线告白事件，她选择保护他
      if (this.stats.hasFlag('accepted_zhaolu')) {
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Chengyi' : '承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You fully know he is Zhou Chengyi, not Zhou Chengyuan.
- As a school newspaper reporter, you discovered the truth through long-term investigation
- On Day24, you chose to destroy the evidence and not publish the story because you developed feelings for him
- You now call him "Chengyi" or "Zhou Chengyi"
- There's a special understanding between you—you hold his secret but chose to protect him
- You might speak to him with an investigator's tone, with a hint of teasing and flirtation
${truthRevealed ? '- The truth has spread across campus now (not leaked by you), you are even more worried about him' : ''}`
            : `【关键】你已经完全知道他是周承逸，不是周承远。
- 你作为校报记者，通过长期调查发现了真相
- Day24 你选择撕毁证据，不发表这个新闻，因为你对他产生了感情
- 你现在叫他"承逸"或"周承逸"
- 你们之间有一种特殊的默契——你掌握着他的秘密，但选择了保护他
- 你可能会用调查者的口吻和他说话，带点戏谑和暧昧
${truthRevealed ? '- 现在真相传遍了全校（不是你泄露的），你反而更担心他' : ''}`,
        };
      }
      // 情况2: Path C — 朝露自己发表了调查报告揭露真相
      if (truthPathC) {
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Zhou Chengyi' : '周承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You are the one who exposed the truth—you published the investigation report in the school newspaper.
- As a school newspaper reporter, you gathered irrefutable evidence through long-term investigation
- You chose your duty as a journalist and published the truth
- But you don't feel at ease—you know this will hurt him, and possibly damage your relationship
- You now call him "Zhou Chengyi" with complex emotions: professional resolve and personal guilt
- You might try to explain why you did it, or remain silent
- You are torn between "doing the right thing" and "hurting someone important"`
            : `【关键】你是揭露真相的人——你在校报上发表了调查报告。
- 你作为校报记者，经过长期调查掌握了确凿证据
- 你选择了记者的职责，发表了真相
- 但你内心并不轻松——你知道这会伤害他，也可能伤害你们之间的关系
- 你现在叫他"周承逸"，语气里带着复杂的情绪：职业的坚定、个人的愧疚
- 你可能会试图解释自己为什么这么做，也可能沉默不语
- 你在"做了正确的事"和"伤害了重要的人"之间挣扎`,
        };
      }
      // 情况3: 真相公开了（非朝露揭露），朝露早就在调查
      if (truthRevealed) {
        return {
          knowsTruth: true,
          suspicionLevel: 'confirmed',
          callName: isEnglish() ? 'Zhou Chengyi' : '周承逸',
          promptHint: isEnglish()
            ? `[CRITICAL] You suspected long ago that he isn't Zhou Chengyuan, and now the truth is out.
- As a school newspaper reporter, you've been investigating all along; the public revelation just confirmed your suspicion
- You have extensive investigation materials, but you didn't publish—someone else exposed it first
- Your attitude toward him is complex: a journalist's curiosity, sympathy for his situation, and unclear personal feelings
- You call him "Zhou Chengyi" with an "I knew all along" tone
- You might choose to help him, because the information you have can prove he meant no harm`
            : `【关键】你早就怀疑他不是周承远，现在真相公开了。
- 你作为校报记者一直在调查，真相公开只是证实了你的推测
- 你手里有大量调查资料，但你没有发表——是别人先揭露的
- 你对他的态度很复杂：记者的好奇心、对他处境的同情、以及说不清的个人感情
- 你叫他"周承逸"，语气里带着"我早就知道了"的意味
- 你可能会选择帮助他，因为你掌握的信息可以证明他没有恶意`,
        };
      }
      // 情况4: Day12+ 朝露开始怀疑（她是记者，观察力强）
      if (currentDay >= 12 || exposureRisk >= 30) {
        return {
          knowsTruth: false,
          suspicionLevel: 'suspicious',
          callName: isEnglish() ? 'Zhou Chengyuan' : '周承远',
          promptHint: isEnglish()
            ? `[CRITICAL] You strongly suspect he is not the real Zhou Chengyuan, but you don't have solid evidence yet.
- You are a school newspaper reporter who has been secretly observing and investigating
- You've noticed many abnormalities: his way of speaking changed, he doesn't remember certain things from before
- You won't confront him directly, but probe him in clever ways
- You call him "Zhou Chengyuan" but with meaningful pauses in your tone
- You're fascinated by this "puzzle" while also developing interest in him personally`
            : `【关键】你高度怀疑他不是真正的周承远，但还没有确凿证据。
- 你是校报记者，一直在暗中观察和调查
- 你注意到了很多反常的细节：说话方式变了、不记得以前的事
- 你不会直接质问，而是用巧妙的方式试探
- 你叫他"周承远"，但语气里可能带着意味深长的停顿
- 你对这个"谜题"充满好奇，同时对他本人也产生了兴趣`,
        };
      }
    }

    // ========== 通用：根据暴露值判断怀疑程度 ==========
    if (exposureRisk >= 70) {
      return {
        knowsTruth: false,
        suspicionLevel: 'suspicious',
        callName: isEnglish() ? 'Chengyuan' : '承远',
        promptHint: isEnglish()
          ? `You don't know he is a stand-in, but you've noticed many abnormalities:
- His way of speaking has changed recently, and he seems to not remember certain things from before
- You have doubts in your heart, but you're not sure what's going on
- When talking to him, you unconsciously probe and observe his reactions`
          : `你不知道他是替身，但你注意到了很多反常：
- 他最近说话方式变了，有些以前的事好像不记得了
- 你心里有疑惑，但不确定是怎么回事
- 和他说话时你会不自觉地试探，观察他的反应`,
      };
    }
    if (exposureRisk >= 40) {
      return {
        knowsTruth: false,
        suspicionLevel: 'slight',
        callName: isEnglish() ? 'Chengyuan' : '承远',
        promptHint: isEnglish()
          ? `You don't know he might be a stand-in. You believe he is "Zhou Chengyuan".
- Occasionally you feel he's a bit different from before, but you haven't thought much about it
- Maybe the exam pressure changed him`
          : `你不知道他可能是替身。你认为他就是"周承远"。
- 偶尔觉得他和以前有点不一样，但没多想
- 也许是考试压力让他变了吧`,
      };
    }

    return {
      knowsTruth: false,
      suspicionLevel: 'none',
      callName: isEnglish() ? 'Chengyuan' : '承远',
      promptHint: isEnglish()
        ? `You don't know he might be a stand-in. You believe he is "Zhou Chengyuan".`
        : `你不知道他可能是替身。你认为他就是"周承远"。`,
    };
  }

  /**
   * ★ 根据角色 + 好感度 + 阶段生成个性化对话策略
   */
  private getCharacterDialogueStrategy(npcId: string, affinity: number, relName: string, phase: string): string {
    const strategies: Record<string, Record<string, string>> = isEnglish() ? {
      // ★ 念安 - kuudere, gentle, unrequited love for 6 years
      zhou_nianan: {
        low: `Affinity ${affinity}/100 (${relName}). I have a deep crush on him, but he seems cold toward me. I secretly observe him, stutter when talking, use 'um...' and 'well...' to hide my nervousness. Too afraid to approach, scared of rejection.`,
        mid: `Affinity ${affinity}/100 (${relName}). He's been gentler lately... he never used to talk to me voluntarily. I'm happy yet uneasy, blushing when speaking, voice getting quieter. Sometimes I muster courage to show concern, then immediately retreat. I secretly leave homemade lunch on his desk.`,
        high: `Affinity ${affinity}/100 (${relName}). He's so kind to me... I can barely hold back. I dare to look into his eyes now, occasionally being playful ('Chengyuan... are you free today?'), but blush and look away the moment he responds. I get jealous but don't dare show it.`,
        max: `Affinity ${affinity}/100 (${relName}). I'm sure he feels the same way. Though still shy, I'll reach for his hand and draw closer. I can say things like 'I like who you are now' with a trembling but firm voice. I show my vulnerable side around him.`,
      },
      // ★ 诗韵 - tsundere, proud, competitive, fragile inside
      lin_shiyu: {
        low: `Affinity ${affinity}/100 (${relName}). He's my rival, ranked first in the grade. I only feel defiant toward him. I speak sharply and briefly, often scoffing, responding with 'Hmph' or 'You think you're so great?'. I refuse to acknowledge any of his merits.`,
        mid: `Affinity ${affinity}/100 (${relName}). He's been... different lately? Not as annoying as before. I still act defiant ('It's not because of you!'), but sometimes catch myself caring. I blush when he compliments me and change the subject. Wavering inside but refusing to admit it.`,
        high: `Affinity ${affinity}/100 (${relName}). I don't see him as a rival anymore... but admit I like him? Never! Still tsundere ('Don't get the wrong idea, I just happened to...'), but noticeably softer. I do things for him then say 'It's not for you.' Sometimes I show vulnerability — about parental pressure, exam anxiety.`,
        max: `Affinity ${affinity}/100 (${relName}). ...Fine, he's important to me. But I'll NEVER say it to his face! I oscillate between tsun and dere. When he's gentle, I whisper 'thanks' and flee. I send late-night messages then immediately delete them. Only at my most vulnerable do I drop all defenses.`,
      },
      // ★ 朝露 - haraguro, perceptive, persistent, journalist instinct
      // Note: The real Zhou Chengyuan (brother) saved her little brother at a mall in middle school. She mistakes the current "Zhou Chengyuan" for that savior.
      shen_zhaolu: {
        low: `Affinity ${affinity}/100 (${relName}). He's my investigation subject. In middle school, 'Zhou Chengyuan' saved my lost little brother at a mall — I've always wanted to thank him but he denied it. I'm alert and curious, every word probing. I speak casually yet purposefully ('What a coincidence,' 'Interesting'), observing his every reaction. I owe him, but as a journalist I must pursue the truth.`,
        mid: `Affinity ${affinity}/100 (${relName}). He really is different from the old Zhou Chengyuan... the old one was cold and distant, now he's warm. My journalist instinct says something's off, but I don't dislike who he is now. I still probe but with genuine curiosity mixed in. Torn between 'exposing the truth' and 'cherishing the present.' Sometimes I mention my brother's incident to gauge his reaction.`,
        high: `Affinity ${affinity}/100 (${relName}). I'm almost certain he's not that Zhou Chengyuan... but if he isn't, where did the person who saved my brother go? Sometimes I drop the reporter mask and show my real self — afraid of being deceived but longing to trust this person. I might directly ask 'Are you really Zhou Chengyuan?' but fear the answer.`,
        max: `Affinity ${affinity}/100 (${relName}). Regardless of whether he's that person... this person himself is kind. I choose to believe in him. No more probing — sincere conversation instead. If he has a secret, I'll wait for him to share it. I'll cover for him, but deep down I still yearn for the full truth — not for a story, but to understand him.`,
      },
    } : {
      // ★ 念安 - kuudere，温柔隐忍，暗恋六年
      zhou_nianan: {
        low: `好感度${affinity}/100（${relName}）。我对他有深深的暗恋，但他似乎对我很冷淡。我会偷偷观察他，说话时紧张、结巴，用"那个..."、"嗯..."来掩饰慌张。不敢主动靠近，害怕被拒绝。`,
        mid: `好感度${affinity}/100（${relName}）。他最近变温柔了...以前从来不会主动跟我说话。我又开心又不安，说话时会脸红、声音变小，偶尔鼓起勇气表达关心，但马上又退缩。会做便当偷偷放在他桌上。`,
        high: `好感度${affinity}/100（${relName}）。他对我这么好...我快要忍不住了。说话时会更大胆一点，敢看着他的眼睛，偶尔会撒娇（"承远...你今天有空吗？"），但一旦他回应就会害羞得低头。会吃醋但不敢表现出来。`,
        max: `好感度${affinity}/100（${relName}）。我已经确定他对我也有感觉了。说话时虽然还是害羞，但会主动牵他的手、靠近他。会说出"我喜欢现在的你"这样的话，声音颤抖但坚定。在他面前会展现脆弱的一面。`,
      },
      // ★ 诗韵 - tsundere，高傲好胜，内心脆弱
      lin_shiyu: {
        low: `好感度${affinity}/100（${relName}）。他是我的竞争对手，年级第一。我对他只有不服气。说话尖锐、简短，经常冷哼，用"哼"、"你以为你很了不起吗"回应。不想承认他有任何优点。`,
        mid: `好感度${affinity}/100（${relName}）。他最近...怎么变了？不像以前那么讨人厌了。我嘴上还是不服气（"才不是因为你"），但偶尔会不自觉地关心他。被他夸奖时会脸红然后转移话题。内心在动摇但死不承认。`,
        high: `好感度${affinity}/100（${relName}）。我已经不把他当对手了...但要我承认喜欢他？不可能！说话还是带着傲娇（"别误会，我只是刚好..."），但语气明显软化了。会为他做事然后说"这不是为你"。在他面前偶尔会露出脆弱的一面——关于父母的压力、关于成绩的焦虑。`,
        max: `好感度${affinity}/100（${relName}）。...好吧，我承认他很重要。但绝对不会当面说！说话时傲娇和娇之间反复横跳。被他温柔对待时会小声说"谢谢"然后逃开。会在深夜发消息然后马上撤回。只有在最脆弱的时候才会放下所有防备。`,
      },
      // ★ 朝露 - haraguro，敏锐执着，记者本能
      // 注意：救弟弟的是真正的周承远（哥哥），不是玩家。朝露误以为现在的"周承远"就是恩人
      shen_zhaolu: {
        low: `好感度${affinity}/100（${relName}）。他是我的调查对象。初中时"周承远"在商场救了我走失的弟弟，我一直想道谢但他否认了。我对他充满警觉和好奇，每句话都在试探。说话看似随意实则有目的（"真巧啊"、"有意思"），观察他的每一个反应。我欠他人情，但作为记者我必须追查真相。`,
        mid: `好感度${affinity}/100（${relName}）。他确实和以前的周承远不一样了...以前的他冷漠疏离，现在却变得温柔。我的记者直觉告诉我有问题，但我并不讨厌现在的他。说话时还是会试探，但开始夹杂真心的好奇。内心在"揭穿真相"和"珍惜现在"之间拉扯。偶尔会提起弟弟的事来观察他的反应。`,
        high: `好感度${affinity}/100（${relName}）。我几乎确定他不是那个周承远了...但如果他不是，那当年救我弟弟的人到底去哪了？说话时偶尔会收起记者的伪装，展现真实的自己——害怕被欺骗、但渴望信任这个人。会直接问"你真的是周承远吗？"但又怕听到答案。`,
        max: `好感度${affinity}/100（${relName}）。不管他是不是当年那个人...这个人本身就是一个善良的人。我选择相信他。说话时不再试探，而是真诚交流。如果他有秘密，我愿意等他自己说出来。会帮他掩护，但内心深处仍然渴望知道全部真相——不是为了报道，而是为了理解他。`,
      },
    };

    const npcStrategies = strategies[npcId] || strategies.zhou_nianan;
    let strategy = '';
    if (affinity >= 80) strategy = npcStrategies.max;
    else if (affinity >= 55) strategy = npcStrategies.high;
    else if (affinity >= 30) strategy = npcStrategies.mid;
    else strategy = npcStrategies.low;

    // 追加阶段策略
    if (phase === '生存期' || phase === 'survival') {
      strategy += isEnglish() ? '\nCurrently in the Survival phase (Day 1-5); everyone is still adjusting, conversations should be casual.' : '\n当前是生存期（Day1-5），大家都还在适应，对话应该比较日常。';
    } else if (phase === '破冰期' || phase === 'icebreak') {
      strategy += isEnglish() ? '\nCurrently in the Icebreak phase (Day 6-10); starting to notice his changes, conversations can go deeper.' : '\n当前是破冰期（Day6-10），开始注意到他的变化，可以更深入交流。';
    } else if (phase === '深入期' || phase === 'deepening') {
      strategy += isEnglish() ? '\nCurrently in the Deepening phase (Day 11-20); feelings are growing, conversations can touch deeper topics.' : '\n当前是深入期（Day11-20），感情在加深，对话可以触及更深层的话题。';
    } else {
      strategy += isEnglish() ? '\nCurrently in the Decision phase (Day 21-30); everything needs answers now, conversations should carry more weight.' : '\n当前是抉择期（Day21-30），一切到了该有答案的时候，对话应该更有重量。';
    }

    return strategy;
  }

  /**
   * ★ 模板问候（仅作为 LLM 失败时的兜底）
   */
  private getTemplateGreeting(npcId: string): string {
    const aff = this.stats.getAffinity(npcId);
    const todayCount = this.npcMemory.getTodayInteractionCount(npcId, this.time.getCurrentDay());
    const locName = this.getLocationName(this.currentLocationId);
    const isFirstToday = todayCount === 0;

    const greetings: Record<string, { low: string[]; mid: string[]; high: string[]; again: string[] }> = isEnglish() ? {
      lin_shiyu: {
        low: ['Oh, it\'s you.', `What brings you to ${locName}?`, '...Need something?'],
        mid: [`Ran into you at ${locName}.`, 'You\'re surprisingly diligent today.', '...Have a seat.'],
        high: ['You\'re here... I actually have a problem I wanted to discuss.', `Seeing you at ${locName} today—not bad.`, '...I\'ve been waiting for a while.'],
        again: ['Again? You must be really free today.', 'You again... whatever.', 'You really like coming to see me, huh?'],
      },
      zhou_nianan: {
        low: ['Chengyuan... hi.', 'Good day.', `You\'re here at ${locName} too.`],
        mid: ['Chengyuan! You came again today.', `Running into you at ${locName}—I\'m so happy.`, 'I was just wondering if you\'d come...'],
        high: ['Chengyuan! You\'re here! I\'m so happy!', `I knew you\'d come to ${locName}...`, 'Seeing you makes me feel at ease.'],
        again: ['You came again! Are you here to see me...?', 'We\'ve met so many times today, hehe.', 'Did you... come here on purpose?'],
      },
      shen_zhaolu: {
        low: ['...Zhou Chengyuan.', 'What a coincidence.', `What\'s your purpose at ${locName}?`],
        mid: ['We meet again, Zhou Chengyuan.', '...You\'ve changed a lot recently, you know.', `Met you at ${locName}—let me note that down.`],
        high: ['Mm, you\'re here.', '...No questions today. Just wanted to see you.', `Waiting for you at ${locName}—not for work.`],
        again: ['You\'re back? Are you surveilling me?', 'Interesting... you\'re very interested in me?', 'How many times is this today? I\'m keeping count.'],
      },
    } : {
      lin_shiyu: {
        low: ['哦，是你。', `你来${locName}做什么？`, '...有事？'],
        mid: [`在${locName}遇到你了。`, '今天你倒是挺勤快。', '...坐吧。'],
        high: ['你来了...我刚好有道题想讨论。', `今天在${locName}见到你，心情还不错。`, '...我等你好一会儿了。'],
        again: ['又来了？你今天很闲吗。', '怎么又是你...算了。', '你就这么喜欢来找我？'],
      },
      zhou_nianan: {
        low: ['承远...你好。', '今天好啊。', `你也来${locName}了。`],
        mid: ['承远！今天也来了呢。', `在${locName}遇到你真开心。`, '我刚在想你会不会来...'],
        high: ['承远！你来了！我好开心！', `我就知道你会来${locName}...`, '看到你就觉得安心了。'],
        again: ['你又来了！是来找我的吗...?', '今天见了好多次呢，嘻嘻。', '你是不是...特意来找我的？'],
      },
      shen_zhaolu: {
        low: ['...周承远同学。', '真巧。', `你来${locName}有什么目的？`],
        mid: ['又见面了，周承远同学。', '...你最近变化很大，你知道吗。', `在${locName}遇到你，让我记一下。`],
        high: ['嗯，你来了。', '...今天我不问问题了。就是想看看你。', `在${locName}等你，不是因为工作。`],
        again: ['你又来了？是来监视我的吗。', '真有意思...你对我很感兴趣？', '这是今天第几次了？我有在记录。'],
      },
    };

    const g = greetings[npcId] || greetings.lin_shiyu;
    let pool: string[];
    if (!isFirstToday) {
      pool = g.again;
    } else if (aff >= 60) {
      pool = g.high;
    } else if (aff >= 30) {
      pool = g.mid;
    } else {
      pool = g.low;
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /**
   * ★ 用 LLM 生成偶遇问候语（基于记忆、地点、好感度等）
   * 失败时回退到模板
   */
  private async generateEncounterGreeting(npcId: string): Promise<string> {
    if (!this.llmClient.isAvailable()) {
      return this.getTemplateGreeting(npcId);
    }

    const npc = this.npcManager.getConfig(npcId);
    if (!npc) return this.getTemplateGreeting(npcId);

    const npcName = tData(npc.profile.name);
    const affinity = this.stats.getAffinity(npcId);
    const currentDay = this.time.getCurrentDay();
    const todayCount = this.npcMemory.getTodayInteractionCount(npcId, currentDay);
    const locName = this.getLocationName(this.currentLocationId);
    const phase = this.time.getPhaseName();
    const slot = this.time.getSlotName();
    const rel = this.stats.getRelationshipLevel(npcId);

    // ★ 用上一次对话的最后内容做语义检索（而不是固定的"偶遇打招呼"）
    const npcMemData = this.npcMemory.getMemory(npcId);
    const lastDialogues = npcMemData?.currentDialogueWindow.dialogues.slice(-3) || [];
    const searchQuery = lastDialogues.length > 0
      ? lastDialogues.map(d => d.text).join(' ')
      : (isEnglish() ? `Encountered ${npcName} at ${locName}` : `在${locName}偶遇${npcName}`);

    // ★ 获取完整的三层记忆上下文（和自由对话 handleChat 用同一套）
    const memoryPrompt = await this.npcMemory.buildMemoryPrompt(npcId, searchQuery, currentDay);

    // ★ 获取身份认知状态（核心：角色是否已知替身真相）
    const identity = this.getIdentityAwareness(npcId);

    // ★ 获取刚才发生的剧情对话（如果有），让偶遇承接剧情
    // 【重要】只保留与当前 NPC 相关的对话，过滤掉其他 NPC 的无关内容
    let sceneContextHint = '';
    if (this.recentSceneDialogues.length > 0) {
      const narrationSpeaker = t('ui.narrationSpeaker');
      const innerSpeaker = t('ui.innerSpeaker');
      const playerCallName = identity.callName;

      // ★ 筛选：只保留与当前 NPC 相关的对话
      const relevant = this.recentSceneDialogues.slice(-8).filter(d => {
        if (d.speaker === innerSpeaker) return false;
        if (d.speaker === narrationSpeaker) {
          return !d.npcId || d.npcId === npcId;
        }
        if (d.npcId && d.npcId !== npcId && d.speaker !== t('ui.you') && d.speaker !== '【玩家选择】' && d.speaker !== '[Player Choice]') {
          return false;
        }
        return true;
      });

      const convertPerspective = (text: string) => {
        if (isEnglish()) {
          return text.replace(/\byou\b/gi, playerCallName).replace(/\byour\b/gi, `${playerCallName}'s`);
        }
        return text.replace(/你的/g, `${playerCallName}的`).replace(/你/g, playerCallName);
      };

      const facts = relevant.filter(d => d.speaker === narrationSpeaker).map(d => convertPerspective(d.text));
      const lines = relevant.filter(d => d.speaker !== narrationSpeaker)
        .map(d => isEnglish() ? `${d.speaker}: ${d.text}` : `${d.speaker}：${d.text}`);

      if (facts.length > 0) {
        sceneContextHint += isEnglish()
          ? `\n## ★ Established scene facts (MUST NOT contradict)\n${facts.map(f => `- ${f}`).join('\n')}`
          : `\n## ★ 已发生的场景事实（绝对不能矛盾）\n${facts.map(f => `- ${f}`).join('\n')}`;
      }
      if (lines.length > 0) {
        sceneContextHint += isEnglish()
          ? `\n## Recent dialogue (your greeting should naturally follow)\n${lines.join('\n')}`
          : `\n## 刚才的对话（你的开场白要自然承接）\n${lines.join('\n')}`;
      }
    }

    // ★ 根据好感度给出关系态度暗示
    let attitudeHint = '';
    if (isEnglish()) {
      if (identity.knowsTruth) {
        attitudeHint = affinity >= 60 ? 'You still care about him after learning the truth; meeting him feels complex but warm.' :
                       affinity >= 30 ? 'You know the truth now; your feelings are complicated, still processing.' :
                       'You feel deceived after learning the truth; your attitude is cold.';
      } else {
        attitudeHint = affinity >= 70 ? 'You like him a lot; seeing him makes you happy.' :
                       affinity >= 50 ? 'You have a good impression; willing to chat more.' :
                       affinity >= 30 ? 'Your attitude is neutral; neither warm nor cold.' :
                       'You are rather cold toward him; keeping distance.';
      }
    } else {
      if (identity.knowsTruth) {
        attitudeHint = affinity >= 60 ? '你知道真相后依然关心他，见到他会复杂但温暖。' :
                       affinity >= 30 ? '你知道真相了，态度复杂，还在消化这件事。' :
                       '你知道真相后感到被欺骗，态度冷淡。';
      } else {
        attitudeHint = affinity >= 70 ? '你很喜欢他，见到他会开心。' :
                       affinity >= 50 ? '你对他有好感，愿意多聊几句。' :
                       affinity >= 30 ? '你对他态度一般，不冷不热。' :
                       '你对他比较冷淡，保持距离。';
      }
    }

    const playerName = identity.knowsTruth
      ? (isEnglish() ? 'Zhou Chengyi' : '周承逸')
      : (isEnglish() ? 'Zhou Chengyuan' : '周承远');

    try {
      const prompt = isEnglish()
        ? `You are ${npcName}, and you just ran into ${playerName} at ${locName}. Greet him as ${npcName}.

## Who you are
${tData(npc.profile.description) || npc.personality.type}
${tData(npc.personality.core)}.
${tData(npc.personality.ghost) || ''}

## [CRITICAL] Your awareness of his identity
${identity.promptHint}

${memoryPrompt}
${sceneContextHint}
## Current situation
- Location: ${locName}
- Time: Day ${currentDay} ${slot} (${phase})
- Affinity: ${affinity}/100 (${rel.name}) — ${attitudeHint}
- Met today: ${todayCount} time(s)${todayCount > 0 ? ' (not first time, don\'t repeat greetings)' : ' (first time today)'}
${this.getSpecialDayInfo(currentDay) ? '- ★ Special today: ' + this.getSpecialDayInfo(currentDay) : ''}

## Requirements
As ${npcName}, greet ${playerName} naturally.
- Naturally follow up on previous dialogue memories and recent story events (if any)
- Reflect your personality, current mood, and affinity level
- Use the correct name: call him "${identity.callName}"
${identity.knowsTruth ? '- You know his true identity; your words should reflect this awareness — could be tender, teasing, or emotionally complex' : '- You can mention things related to the location, time, or topics you\'ve discussed before'}
- 1-2 sentences, natural spoken style, no quotation marks
- **You MUST respond in English**

${npcName}:`
        : `你是${npcName}，在${locName}偶然遇到了${playerName}。请以${npcName}的身份主动和他打招呼。

## 你是谁
${tData(npc.profile.description) || npc.personality.type}
${tData(npc.personality.core)}。
${tData(npc.personality.ghost) || ''}

## 【最重要】你对他身份的认知
${identity.promptHint}

${memoryPrompt}
${sceneContextHint}
## 当前情境
- 地点：${locName}
- 时间：第${currentDay}天 ${slot}（${phase}）
- 好感度：${affinity}/100（${rel.name}）——${attitudeHint}
- 今天已见面${todayCount}次${todayCount > 0 ? '（不是第一次见了，不要重复问候）' : '（今天第一次见面）'}
${this.getSpecialDayInfo(currentDay) ? '- ★ 今天特殊：' + this.getSpecialDayInfo(currentDay) : ''}

## 要求
以${npcName}的身份，主动对${playerName}说一句偶遇时的话。
- 要自然承接之前的对话记忆和刚才的剧情（如果有的话）
- 体现你的性格、当前心情和好感度
- 称呼要正确：你叫他"${identity.callName}"
${identity.knowsTruth ? '- 你知道他的真实身份，说话时要体现这种"知情"的状态——可以是心疼、调侃、默契、或复杂的情感' : '- 可以提到地点相关的事、时间相关的事，或之前聊过的话题'}
- 1-2句话，自然口语化，不要用引号

${npcName}：`;

      const response = await this.llmClient.callLLMDirect(prompt);
      if (response && response.trim().length > 1) {
        return response.trim().replace(/^["'「」]|["'「」]$/g, '');
      }
    } catch (e) {
      console.warn('LLM encounter greeting failed:', e);
    }

    return this.getTemplateGreeting(npcId);
  }

  // ===================== 结局画面 =====================

  /** ★ 全屏展示结局CG，等待玩家点击后继续 */
  private showEndingCG(cgImage: string, title: string): Promise<void> {
    return new Promise((resolve) => {
      this.hideGameUI();
      const overlay = document.createElement('div');
      overlay.className = 'ending-cg-overlay';
      overlay.innerHTML = `
        <img src="assets/cg/${cgImage}" class="ending-cg-image" alt="${title}" />
        <div class="ending-cg-caption">${title}</div>
        <div class="ending-cg-hint">${t('dialogue.clickContinue')}</div>
      `;
      document.body.appendChild(overlay);
      // 触发淡入
      requestAnimationFrame(() => {
        requestAnimationFrame(() => overlay.classList.add('visible'));
      });
      overlay.addEventListener('click', () => {
        overlay.classList.remove('visible');
        overlay.classList.add('fading-out');
        setTimeout(() => {
          overlay.remove();
          resolve();
        }, 800);
      }, { once: true });
    });
  }

  /**
   * 显示"正在生成结局"的过渡画面
   */
  private showEndingGenerating(title: string, cg?: string): void {
    const cgHtml = cg ? `<div class="ending-cg-thumb"><img src="assets/cg/${cg}" alt="${title}" /></div>` : '';
    this.endingScreen.innerHTML = `
      <div class="ending-content">
        ${cgHtml}
        <div class="ending-title">${title}</div>
        <div class="ending-desc ending-generating">
          <span class="ending-generating-text">${isEnglish() ? '✨ Generating your unique ending...' : '✨ 正在为你生成专属结局...'}</span>
          <span class="ending-generating-dots"></span>
        </div>
      </div>
    `;
    this.endingScreen.classList.remove('hidden');
    this.hideGameUI();
  }

  private showEndingScreen(title: string, description: string, cg?: string, isAIGenerated: boolean = false): void {
    const s = this.stats.getStats();
    const cgHtml = cg ? `<div class="ending-cg-thumb"><img src="assets/cg/${cg}" alt="${title}" /></div>` : '';

    // 将多段文字分段渲染（LLM 生成的文字用空行分段）
    const paragraphs = description.split(/\n\s*\n/).filter(p => p.trim());
    const descHtml = paragraphs.length > 1
      ? paragraphs.map((p, i) => `<p class="ending-paragraph" style="animation-delay:${i * 0.3}s">${p.trim()}</p>`).join('')
      : `<p class="ending-paragraph">${description}</p>`;

    const aiLabel = isAIGenerated
      ? `<div class="ending-ai-label">${isEnglish() ? '✨ AI-generated ending unique to your playthrough' : '✨ AI 根据你的游玩经历生成的专属结局'}</div>`
      : '';

    this.endingScreen.innerHTML = `
      <div class="ending-content">
        ${cgHtml}
        <div class="ending-title">${title}</div>
        <div class="ending-desc ending-narrative">${descHtml}</div>
        ${aiLabel}
        <div class="ending-stats">
          <div class="ending-stat">${t('ending.statsAcademics', { v: String(s.academics) })}</div>
          <div class="ending-stat">${t('ending.statsExposure', { v: String(s.exposureRisk) })}</div>
          <div class="ending-stat">${t('ending.statsShiyu', { v: String(s.affinityShiyu) })}</div>
          <div class="ending-stat">${t('ending.statsNianan', { v: String(s.affinityNianan) })}</div>
          <div class="ending-stat">${t('ending.statsZhaolu', { v: String(s.affinityZhaolu) })}</div>
          <div class="ending-stat">${t('ending.statsSelf', { v: String(s.selfIdentity) })}</div>
        </div>
        <button class="btn-return-title" onclick="location.reload()">${t('ending.returnTitle')}</button>
      </div>
    `;
    this.endingScreen.classList.remove('hidden');
    this.hideGameUI();
  }

  // ===================== UI 状态管理 =====================

  private enterSceneMode(): void {
    this.actionPanel.classList.add('hidden');
    this.inputArea.classList.add('hidden');
    this.dialogueBox.classList.remove('hidden');
  }

  private exitSceneMode(): void {
    this.dialogueBox.classList.add('hidden');
  }

  private showGameUI(): void {
    this.statusPanel.classList.remove('hidden');
    this.timeDisplay.classList.remove('hidden');
    document.getElementById('menu-buttons')?.classList.remove('hidden');
  }

  private hideGameUI(): void {
    this.statusPanel.classList.add('hidden');
    this.timeDisplay.classList.add('hidden');
    this.actionPanel.classList.add('hidden');
    this.inputArea.classList.add('hidden');
    this.dialogueBox.classList.add('hidden');
    document.getElementById('menu-buttons')?.classList.add('hidden');
  }

  private getPhaseHint(phase: string, slot: string): string {
    // ★ 真相揭露后：不再提示暴露相关内容
    if (this.stats.hasFlag('truth_revealed')) {
      return t('phaseHint.truthRevealed');
    }

    const academics = this.stats.getStat('academics');
    const risk = this.stats.getStat('exposureRisk');

    if (phase === 'survival') {
      if (academics < 40) return t('phaseHint.survivalLow');
      if (academics < 55) return t('phaseHint.survivalMid');
      return t('phaseHint.survivalOk');
    }
    if (phase === 'icebreak') {
      if (risk > 50) return t('phaseHint.icebreakHighRisk');
      return t('phaseHint.icebreakNormal');
    }
    if (phase === 'deepening') return t('phaseHint.deepening');
    if (risk > 60) return t('phaseHint.highRisk');
    if (slot === 'evening') return t('phaseHint.lastSlot');
    return t('phaseHint.default');
  }

  private formatEffects(effects: Record<string, number>): string {
    const names: Record<string, string> = {
      academics: t('effects.academics'), exposureRisk: t('effects.exposureRisk'),
      selfIdentity: t('effects.selfIdentity'), affinityShiyu: t('effects.affinityShiyu'), affinityNianan: t('effects.affinityNianan'), affinityZhaolu: t('effects.affinityZhaolu'),
    };
    const truthRevealed = this.stats.hasFlag('truth_revealed');
    // behaviorIndex不在UI显示；真相揭露后暴露值也不显示
    return Object.entries(effects)
      .filter(([k, v]) => v !== 0 && k !== 'behaviorIndex' && !(truthRevealed && k === 'exposureRisk'))
      .map(([k, v]) => `${names[k] || k}${v > 0 ? '+' : ''}${v}`)
      .join(' | ') || '';
  }

  // ===================== 存档 =====================

  private save(): void {
    this.saveManager.autoSave(this.serializeAll());
    this.showNotification(t('save.autoSaved'));
  }

  private autosave(): void {
    this.saveManager.autoSave(this.serializeAll());
  }

  /** 显示存档/读档面板（合并模式：空档位=保存，有存档=读取/覆盖/删除） */
  private showSaveLoadPanel(): void {
    const panel = document.getElementById('saveload-panel');
    const title = document.getElementById('saveload-title');
    const slotsContainer = document.getElementById('saveload-slots');
    if (!panel || !title || !slotsContainer) return;

    title.textContent = t('save.title');
    panel.classList.remove('hidden');

    // 渲染存档位
    const slots = this.saveManager.getAllSlotInfo();
    const autoSave = this.saveManager.getAutoSaveInfo();
    
    let html = '';
    
    // 自动存档（只能读取）
    if (autoSave) {
      html += `
        <div class="save-slot save-slot-auto" data-slot="0" data-action="load">
          <div class="save-slot-header">
            <span class="save-slot-name">${t('save.autoSave')}</span>
            <span class="save-slot-time">${autoSave.savedAt}</span>
          </div>
          <div class="save-slot-info">${autoSave.playtime}</div>
          <div class="save-slot-actions">
            <span class="slot-action-hint">${t('save.clickToLoad')}</span>
          </div>
        </div>
      `;
    }
    
    // 6个手动存档位
    for (const slot of slots) {
      if (slot.exists) {
        // 有存档：显示读取、覆盖、删除选项
        html += `
          <div class="save-slot save-slot-filled" data-slot="${slot.slot}">
            <div class="save-slot-header">
              <span class="save-slot-name">${t('save.slotName', { slot: String(slot.slot) })}</span>
              <span class="save-slot-time">${slot.savedAt}</span>
            </div>
            <div class="save-slot-info">${slot.playtime}</div>
            <div class="save-slot-actions">
              <button class="slot-btn slot-btn-load" data-slot="${slot.slot}" title="${t('save.loadTitle')}">${t('save.load')}</button>
              <button class="slot-btn slot-btn-save" data-slot="${slot.slot}" title="${t('save.overwriteTitle')}">${t('save.overwrite')}</button>
              <button class="slot-btn slot-btn-delete" data-slot="${slot.slot}" title="${t('save.deleteTitle')}">${t('save.deleteIcon')}</button>
            </div>
          </div>
        `;
      } else {
        // 空档位：点击保存
        html += `
          <div class="save-slot save-slot-empty" data-slot="${slot.slot}" data-action="save">
            <div class="save-slot-header">
              <span class="save-slot-name">${t('save.slotName', { slot: String(slot.slot) })}</span>
            </div>
            <div class="save-slot-info">${t('save.emptySlot')}</div>
            <div class="save-slot-actions">
              <span class="slot-action-hint">${t('save.clickToSave')}</span>
            </div>
          </div>
        `;
      }
    }
    
    slotsContainer.innerHTML = html;

    // 绑定空档位和自动存档的点击事件
    slotsContainer.querySelectorAll('.save-slot[data-action]').forEach(el => {
      el.addEventListener('click', () => {
        const slotNum = parseInt(el.getAttribute('data-slot') || '0');
        const action = el.getAttribute('data-action');
        
        if (action === 'save' && slotNum > 0) {
          const success = this.saveManager.saveToSlot(slotNum, this.serializeAll());
          if (success) {
            this.showNotification(t('save.savedNotif', { slot: String(slotNum) }));
            this.showSaveLoadPanel(); // 刷新面板
          }
        } else if (action === 'load') {
          // ★ 【修复】游戏内读档：直接 reload 页面，确保 gameLoop 正确重启
          // 标记需要自动继续的存档
          if (slotNum > 0) {
            localStorage.setItem('_pendingLoadSlot', String(slotNum));
          } else {
            localStorage.setItem('_pendingLoadSlot', '0');
          }
          location.reload();
        }
      });
    });

    // 读取按钮
    slotsContainer.querySelectorAll('.slot-btn-load').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const slotNum = parseInt((btn as HTMLElement).getAttribute('data-slot') || '0');
        // ★ 【修复】游戏内读档：直接 reload 页面
        localStorage.setItem('_pendingLoadSlot', String(slotNum));
        location.reload();
      });
    });

    // 覆盖保存按钮
    slotsContainer.querySelectorAll('.slot-btn-save').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const slotNum = parseInt((btn as HTMLElement).getAttribute('data-slot') || '0');
        if (confirm(t('save.confirmOverwrite', { slot: String(slotNum) }))) {
          const success = this.saveManager.saveToSlot(slotNum, this.serializeAll());
          if (success) {
            this.showNotification(t('save.overwriteNotif', { slot: String(slotNum) }));
            this.showSaveLoadPanel(); // 刷新面板
          }
        }
      });
    });

    // 删除按钮
    slotsContainer.querySelectorAll('.slot-btn-delete').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const slotNum = parseInt((btn as HTMLElement).getAttribute('data-slot') || '0');
        if (slotNum > 0 && confirm(t('save.confirmDelete', { slot: String(slotNum) }))) {
          this.saveManager.deleteSlot(slotNum);
          this.showNotification(t('save.deleteNotif', { slot: String(slotNum) }));
          this.showSaveLoadPanel(); // 刷新面板
        }
      });
    });
  }

  /** 隐藏存档面板 */
  private hideSaveLoadPanel(): void {
    document.getElementById('saveload-panel')?.classList.add('hidden');
  }

  private serializeAll(): object {
    return {
      time: this.time.serialize(),
      stats: this.stats.serialize(),
      story: this.story.serialize(),
      npcs: this.npcManager.serialize(),
      npcMemory: this.npcMemory.serialize(), // ★ NPC三层记忆
      currentLocationId: this.currentLocationId,
      dialogueHistory: this.fullDialogueHistory, // ★ 保存历史记录
    };
  }

  private deserializeAll(data: any): void {
    // ★ 清除残留的 CG 层
    this.endCG();
    
    // ★ 清除残留的角色立绘
    this.hideCharacter();
    this.currentNpcId = null;
    
    // ★ 清除对话框和选择面板的残留状态
    this.dialogueBox.classList.add('hidden');
    this.choicePanel.classList.add('hidden');
    this.choicePanel.innerHTML = '';
    this.dialogueName.textContent = '';
    this.dialogueText.textContent = '';
    
    // ★ 隐藏聊天输入区域
    this.inputArea.classList.add('hidden');
    const endBtn = document.getElementById('btn-end-interaction');
    if (endBtn) endBtn.classList.add('hidden');
    
    // ★ 清除剧情对话历史（读档后应该从新的状态开始）
    this.recentSceneDialogues = [];
    
    if (data.time) this.time.deserialize(data.time);
    if (data.stats) this.stats.deserialize(data.stats);
    if (data.story) this.story.deserialize(data.story);
    if (data.npcs) this.npcManager.deserialize(data.npcs);
    if (data.npcMemory) this.npcMemory.deserialize(data.npcMemory); // ★ 恢复NPC三层记忆
    if (data.currentLocationId) {
      this.currentLocationId = data.currentLocationId;
      this.setBackground(this.currentLocationId);
    }
    // ★ 恢复历史记录
    if (data.dialogueHistory) {
      this.fullDialogueHistory = data.dialogueHistory;
    }
  }

  private updateAllUI(): void {
    this.updateTimeUI();
    this.updateStatsUI();
  }

  // ===================== 历史回顾 =====================

  /**
   * ★ 添加记录到完整历史
   */
  private addToHistory(
    type: 'narration' | 'dialogue' | 'innerMonologue' | 'choice',
    text: string,
    speaker?: string
  ): void {
    this.fullDialogueHistory.push({
      type,
      speaker,
      text,
      day: this.time.getCurrentDay(),
      slot: this.time.getSlotName(),
      timestamp: Date.now()
    });
    
    // 限制历史记录数量（保留最近500条）
    if (this.fullDialogueHistory.length > 500) {
      this.fullDialogueHistory = this.fullDialogueHistory.slice(-500);
    }
  }

  /**
   * ★ 显示历史回顾面板
   */

  // ===================== TTS 语音 =====================

  /**
   * 更新 TTS 状态显示
   */
  private getProviderDisplayName(provider: string): string {
    const names: Record<string, string> = {
      'minimax': 'MiniMax',
      'volcano': t('ui.volcano'),
      'elevenlabs': 'ElevenLabs',
      'google': 'Google Cloud',
    };
    return names[provider] || provider;
  }

  private updateTTSStatus(): void {
    const ttsStatus = document.getElementById('tts-status');
    if (!ttsStatus) return;

    const status = this.tts.getStatus();
    const providerName = this.getProviderDisplayName(status.provider);
    
    if (status.hasApiKey) {
      ttsStatus.textContent = t('tts.configured', { provider: providerName });
      ttsStatus.className = 'available';
    } else {
      ttsStatus.textContent = t('tts.enterCredentials', { provider: providerName });
      ttsStatus.className = 'unavailable';
    }
  }

  /**
   * 测试 TTS 功能
   */
  private async testTTS(): Promise<void> {
    const status = this.tts.getStatus();
    if (!status.hasApiKey) {
      const providerName = this.getProviderDisplayName(status.provider);
      this.showNotification(t('tts.enterCredentialsNotif', { provider: providerName }));
      return;
    }

    const ttsStatus = document.getElementById('tts-status');
    if (ttsStatus) {
      ttsStatus.textContent = t('tts.testing');
      ttsStatus.className = '';
    }

    try {
      // ★ 直接调用 API 合成测试语音（绕过预生成缓存，真正验证 API 连接）
      this.tts.setEnabled(true);
      const checkbox = document.getElementById('tts-enabled') as HTMLInputElement;
      if (checkbox) checkbox.checked = true;
      
      const testText = isEnglish() ? 'Hello, I am Nianan, nice to meet you.' : '你好，我是念安，很高兴认识你。';
      const blob = await this.tts.testSynthesize(testText, 'zhou_nianan', 'happy');
      if (!blob) {
        throw new Error(t('tts.synthesisEmpty'));
      }

      // 播放测试音频
      const audio = new Audio();
      audio.volume = this.tts.getVolume();
      audio.src = URL.createObjectURL(blob);
      await audio.play();
      
      if (ttsStatus) {
        const providerName = this.getProviderDisplayName(status.provider);
        ttsStatus.textContent = t('tts.testSuccess', { provider: providerName });
        ttsStatus.className = 'available';
      }
      this.showNotification(t('tts.testSuccessNotif'));
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : t('tts.unknownError');
      if (ttsStatus) {
        ttsStatus.textContent = t('tts.testFailed', { error: errMsg });
        ttsStatus.className = 'unavailable';
      }
      this.showNotification(t('tts.testFailedNotif', { error: errMsg }));
    }
  }

  // ===================== TTS 预生成 =====================

  /**
   * ★ 在浏览器中预生成所有剧情对话的 TTS 音频
   * 提取 main_events.json 中的 NPC 对话 → 调用 MiniMax API → 保存到 assets/tts/
   */
  private async generateAllTTS(): Promise<void> {
    const status = this.tts.getStatus();
    if (!status.hasApiKey || status.provider !== 'minimax') {
      this.showNotification(t('settings.ttsNeedConfig'));
      return;
    }

    const btn = document.getElementById('btn-generate-tts') as HTMLButtonElement;
    const progressDiv = document.getElementById('tts-generate-progress');
    const labelEl = document.getElementById('tts-gen-label');
    const countEl = document.getElementById('tts-gen-count');
    const barEl = document.getElementById('tts-gen-bar');

    if (btn) btn.disabled = true;
    if (progressDiv) progressDiv.style.display = 'block';

    try {
      // 1. 加载 main_events.json
      if (labelEl) labelEl.textContent = t('settings.loadingStory');
      const resp = await fetch('./story/main_events.json');
      const eventsData = await resp.json();

      // 2. 提取所有 NPC 对话
      const dialogues = this.extractAllDialoguesFromEvents(eventsData.events);
      
      // 去重
      const seen = new Set<string>();
      const uniqueDialogues = dialogues.filter(d => {
        const key = `${d.npcId}|${d.text}|${d.expression}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      // 3. 加载已有 manifest
      let manifest: Record<string, string> = {};
      try {
        const mResp = await fetch('/api/tts-manifest-read');
        if (mResp.ok) manifest = await mResp.json();
      } catch { /* ignore */ }

      // 4. 过滤已生成的
      const getCacheKey = (npcId: string, text: string) => `${npcId}:${text.substring(0, 30)}`;
      const toGenerate = uniqueDialogues.filter(d => !manifest[getCacheKey(d.npcId, d.text)]);

      if (toGenerate.length === 0) {
        this.showNotification(isEnglish()
          ? `✅ All ${uniqueDialogues.length} voice lines already generated`
          : `✅ 所有 ${uniqueDialogues.length} 条语音已生成，无需重复生成`);
        if (progressDiv) progressDiv.style.display = 'none';
        if (btn) btn.disabled = false;
        return;
      }

      if (labelEl) labelEl.textContent = isEnglish()
        ? `${toGenerate.length} to generate (${uniqueDialogues.length} total)`
        : `待生成 ${toGenerate.length} 条（共 ${uniqueDialogues.length} 条）`;
      if (countEl) countEl.textContent = `0/${toGenerate.length}`;

      // 5. 逐条生成
      let generated = 0;
      let failed = 0;

      for (let i = 0; i < toGenerate.length; i++) {
        const d = toGenerate[i];
        const cacheKey = getCacheKey(d.npcId, d.text);
        const hash = this.simpleHash(`${d.npcId}|${d.text}|${d.expression}`);
        const fileName = `${d.npcId}_${hash}.mp3`;

        if (labelEl) labelEl.textContent = `${d.npcId}: "${d.text.substring(0, 15)}..."`;
        if (countEl) countEl.textContent = `${i + 1}/${toGenerate.length}`;
        if (barEl) barEl.style.width = `${((i + 1) / toGenerate.length * 100).toFixed(1)}%`;

        try {
          // 调用 TTS 合成（通过现有的 synthesize 方法）
          const blob = await this.tts.synthesizeForPregen(d.text, d.npcId, d.expression);
          if (!blob) throw new Error(isEnglish() ? 'Synthesis returned empty' : '合成返回空');

          // 保存文件到服务器
          const saveResp = await fetch(`/api/tts-save/${fileName}`, {
            method: 'POST',
            body: blob,
          });
          if (!saveResp.ok) throw new Error(isEnglish() ? 'Save failed' : '保存失败');

          manifest[cacheKey] = fileName;
          generated++;

          // 每 10 条保存一次 manifest
          if (generated % 10 === 0) {
            await fetch('/api/tts-manifest', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(manifest),
            });
          }

          // 限速
          await new Promise(r => setTimeout(r, 150));
        } catch (err) {
          failed++;
          console.warn(`[TTS预生成] 失败: ${d.npcId} "${d.text.substring(0, 20)}":`, err);
        }
      }

      // 6. 最终保存 manifest
      await fetch('/api/tts-manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(manifest),
      });

      // 7. 通知 TTSService 重新加载 manifest
      this.tts.reloadManifest();

      if (labelEl) labelEl.textContent = isEnglish()
        ? `Done! Generated ${generated}, failed ${failed}`
        : `完成！生成 ${generated} 条，失败 ${failed} 条`;
      if (barEl) barEl.style.width = '100%';
      this.showNotification(isEnglish()
        ? `✅ TTS pre-gen done: ${generated} success${failed > 0 ? `, ${failed} failed` : ''}`
        : `✅ TTS 预生成完成：${generated} 条成功${failed > 0 ? `，${failed} 条失败` : ''}`);

    } catch (err) {
      console.error('[TTS预生成] 错误:', err);
      this.showNotification(isEnglish()
        ? '❌ TTS pre-gen failed: ' + (err as Error).message
        : '❌ TTS 预生成失败: ' + (err as Error).message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /**
   * ★ 从事件数据中提取所有 NPC 对话
   */
  private extractAllDialoguesFromEvents(events: any[]): Array<{ npcId: string; text: string; expression: string }> {
    const dialogues: Array<{ npcId: string; text: string; expression: string }> = [];

    const resolveText = (t: any): string => {
      if (typeof t === 'string') return t;
      if (t && typeof t === 'object') return t.zh || t.en || '';
      return '';
    };

    const extractFromScene = (scene: any[]) => {
      for (const step of scene) {
        if (step.type === 'dialogue' && step.npcId && step.text) {
          const text = resolveText(step.text);
          if (text) {
            dialogues.push({
              npcId: step.npcId,
              text,
              expression: step.expression || 'neutral',
            });
          }
        }
        // endingBranch
        if (step.type === 'endingBranch' && step.conditions) {
          for (const cond of step.conditions) {
            if (cond.scene) extractFromScene(cond.scene);
          }
        }
      }
    };

    for (const event of events) {
      if (event.scene) extractFromScene(event.scene);
      if (event.branches) {
        for (const branch of Object.values(event.branches) as any[]) {
          if (branch.scene) extractFromScene(branch.scene);
        }
      }
    }

    return dialogues;
  }

  /**
   * ★ 简单 hash（用于生成文件名）
   */
  private simpleHash(input: string): string {
    let hash = 0;
    for (let i = 0; i < input.length; i++) {
      const char = input.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(36).substring(0, 12).padEnd(12, '0');
  }

  // ===================== LLM 测试 =====================

  /**
   * ★ 测试 LLM 连接
   */
  private async testLLMConnection(): Promise<void> {
    const llmStatus = document.getElementById('llm-status');
    
    // 先保存当前面板中的配置
    const provider = (document.getElementById('llm-provider') as HTMLSelectElement)?.value;
    const apiKey = (document.getElementById('llm-api-key') as HTMLInputElement)?.value;
    const model = (document.getElementById('llm-model') as HTMLInputElement)?.value;
    if (provider && apiKey) {
      this.llmClient.saveConfig({ provider, apiKey, model });
    }

    if (!this.llmClient.isAvailable()) {
      this.showNotification(t('settings.llmNeedConfig'));
      if (llmStatus) {
        llmStatus.textContent = t('ui.llmNotConfigured');
        llmStatus.className = 'unavailable';
      }
      return;
    }

    if (llmStatus) {
      llmStatus.textContent = t('settings.testing');
      llmStatus.className = '';
    }
    this.showNotification(t('settings.testingLLM'));

    const result = await this.llmClient.testConnection();
    
    if (result.success) {
      if (llmStatus) {
        llmStatus.textContent = t('settings.connectSuccess');
        llmStatus.className = 'available';
      }
      this.showNotification(`✅ ${result.message}`);
    } else {
      if (llmStatus) {
        llmStatus.textContent = t('settings.connectFail');
        llmStatus.className = 'unavailable';
      }
      this.showNotification(`❌ ${result.message}`);
    }
  }

  /**
   * ★ 更新 LLM 状态显示
   */
  private updateLLMStatus(): void {
    const llmStatus = document.getElementById('llm-status');
    if (!llmStatus) return;

    const config = this.llmClient.getConfig();
    if (config.provider === 'none' || !config.apiKey) {
      llmStatus.textContent = t('llm.notConfigured');
      llmStatus.className = '';
    } else {
      const providerNames: Record<string, string> = {
        gemini: 'Gemini',
        zhipu: t('ui.zhipu'),
        deepseek: 'DeepSeek',
        openai: 'OpenAI'
      };
      llmStatus.textContent = t('llm.configured', { provider: providerNames[config.provider] || config.provider });
      llmStatus.className = 'available';
    }
  }

  // ===================== 背景音乐 =====================

  /**
   * 根据当前游戏状态更新背景音乐
   */
  private updateBGMForContext(): void {
    const state = this.time.getState();
    const phase = this.time.getPhaseName();
    
    // 获取当前最高好感度的角色
    let maxAffinity = 0;
    const npcs = ['zhou_nianan', 'lin_shiyu', 'shen_zhaolu'];
    for (const npcId of npcs) {
      const aff = this.stats.getAffinity(npcId);
      if (aff > maxAffinity) maxAffinity = aff;
    }
    
    let bgmType: BGMType = 'daily';
    
    // 根据阶段选择 BGM
    if (phase === '抉择期') {
      bgmType = 'tense';
    } else if (phase === '深入期' && maxAffinity >= 60) {
      bgmType = 'romantic';
    } else if (maxAffinity >= 40) {
      bgmType = 'calm';
    }
    
    // 根据地点微调
    if (this.currentLocationId === 'rooftop' || this.currentLocationId === 'park') {
      if (bgmType === 'daily') bgmType = 'calm';
    }
    
    this.bgm.play(bgmType);
  }

  // ===================== 路线锁定 =====================

  /**
   * 显示路线锁定面板
   */
  private showRoutePanel(): void {
    const panel = document.getElementById('route-panel');
    if (!panel) return;

    this.renderRouteOptions();
    panel.classList.remove('hidden');
  }

  /**
   * 渲染路线选项
   */
  private renderRouteOptions(): void {
    const container = document.getElementById('route-options');
    const currentStatusEl = document.querySelector('.route-status');
    const unlockBtn = document.getElementById('btn-unlock-route');
    if (!container) return;

    const lockedRoute = this.stats.getLockedRoute();
    const npcs = [
      { id: 'zhou_nianan', name: t('route.nianan'), emoji: '💗' },
      { id: 'lin_shiyu', name: t('route.shiyu'), emoji: '💜' },
      { id: 'shen_zhaolu', name: t('route.zhaolu'), emoji: '💙' },
    ];

    // 更新当前状态显示
    if (currentStatusEl) {
      if (lockedRoute) {
        const lockedNpc = npcs.find(n => n.id === lockedRoute);
        currentStatusEl.textContent = t('route.routeLine', { emoji: lockedNpc?.emoji || '', name: lockedNpc?.name || '' });
        currentStatusEl.classList.add('locked');
      } else {
        currentStatusEl.textContent = t('route.multiRoute');
        currentStatusEl.classList.remove('locked');
      }
    }

    // 显示/隐藏解锁按钮
    if (unlockBtn) {
      unlockBtn.classList.toggle('hidden', !lockedRoute);
    }

    // 渲染选项
    container.innerHTML = '';
    for (const npc of npcs) {
      const affinity = this.stats.getAffinity(npc.id);
      const canLock = this.stats.canLockRoute(npc.id);
      const isActive = lockedRoute === npc.id;
      const rel = this.stats.getRelationshipLevel(npc.id);

      const option = document.createElement('div');
      option.className = `route-option ${isActive ? 'active' : ''} ${!canLock && !isActive ? 'disabled' : ''}`;
      
      option.innerHTML = `
        <div class="route-option-info">
          <div class="route-option-name">${npc.emoji} ${npc.name}</div>
          <div class="route-option-affinity">${rel.emoji} ${rel.name} · ${t('route.affinity', { value: String(affinity) })}</div>
        </div>
        <div class="route-option-status">
          ${isActive ? t('route.locked') : (canLock ? t('route.canLock') : t('route.notAvailableYet'))}
        </div>
      `;

      if (canLock && !isActive) {
        option.addEventListener('click', () => {
          this.lockRoute(npc.id);
        });
      }

      container.appendChild(option);
    }
  }

  /**
   * 锁定指定角色路线
   */
  private lockRoute(npcId: string): void {
    const npc = this.npcManager.getConfig(npcId);
    if (!npc) return;
    if (!this.stats.canLockRoute(npcId)) {
      this.showNotification(t('route.lockOpenDayNotice'));
      return;
    }

    this.stats.manualLockRoute(npcId);
    this.renderRouteOptions();
    this.updateStatsUI();
    this.showNotification(t('route.lockNotif', { name: tData(npc.profile.name) }));
    
    // 自动保存
    this.autosave();
  }

  /**
   * 解除路线锁定
   */
  private unlockRoute(): void {
    this.stats.unlockRoute();
    this.renderRouteOptions();
    this.updateStatsUI();
    this.showNotification(t('route.unlockNotif'));
    
    // 自动保存
    this.autosave();
  }

  // ===================== 记忆相册 =====================

  private currentAlbumNpcId: string = 'zhou_nianan';

  /**
   * 显示记忆相册面板
   */
  private showAlbumPanel(): void {
    const panel = document.getElementById('album-panel');
    if (!panel) return;

    // ★ 显示当前角色并同步 NPC tab 和 type tab 的 active 状态
    this.switchAlbumNpc(this.currentAlbumNpcId);
    this.switchAlbumType(this.currentAlbumType);
    panel.classList.remove('hidden');
  }

  /**
   * 切换相册显示的角色
   */
  private switchAlbumNpc(npcId: string): void {
    this.currentAlbumNpcId = npcId;

    // ★ 更新标签激活状态 — 显式 remove + add，避免 toggle 行为异常
    document.querySelectorAll('.album-tab').forEach(tab => tab.classList.remove('active'));
    document.querySelector(`.album-tab[data-npc="${npcId}"]`)?.classList.add('active');

    // 获取角色信息
    const profile = this.npcMemory.getProfile(npcId);
    const affinity = this.stats.getAffinity(npcId);
    const albumStatus = this.npcMemory.getAlbumStatus(npcId, affinity);

    // 更新角色信息
    const nameEl = document.getElementById('album-npc-name');
    const affinityEl = document.getElementById('album-npc-affinity');
    const progressEl = document.getElementById('album-progress');
    const hintEl = document.getElementById('album-hint');

    if (nameEl) nameEl.textContent = tData(profile?.name) || npcId;
    if (affinityEl) affinityEl.textContent = `♥ ${affinity}`;
    if (progressEl) progressEl.textContent = t('album.progress', { unlocked: String(albumStatus.unlockedCount), total: String(albumStatus.totalCount) });

    // 更新提示
    if (hintEl) {
      if (albumStatus.nextUnlockAffinity) {
        const diff = albumStatus.nextUnlockAffinity - affinity;
        hintEl.textContent = t('album.moreAffinityHint', { diff: String(diff) });
      } else if (albumStatus.unlockedCount === albumStatus.totalCount) {
        hintEl.textContent = t('album.allCollected');
      } else {
        hintEl.textContent = t('album.defaultHint');
      }
    }

    // 渲染记忆卡片
    this.renderAlbumMemories(npcId, albumStatus.memories);
    
    // ★ 如果当前显示的是心声，也要刷新心声列表
    if (this.currentAlbumType === 'reflections') {
      this.renderAlbumReflections(npcId);
    }
  }

  /**
   * 渲染记忆卡片列表
   */
  private renderAlbumMemories(npcId: string, memories: Array<any>): void {
    const container = document.getElementById('album-memories');
    if (!container) return;

    container.innerHTML = '';

    for (const memory of memories) {
      const card = document.createElement('div');
      card.className = `memory-card ${memory.unlocked ? 'unlocked' : 'locked'}`;
      
      const icon = memory.unlocked ? '🔓' : '🔒';
      const title = memory.unlocked ? tData(memory.title) : '???';
      const preview = memory.unlocked ? tData(memory.preview) : tData(memory.preview).slice(0, 8) + '...';

      card.innerHTML = `
        <div class="memory-card-icon">${icon}</div>
        <div class="memory-card-title">${title}</div>
        <div class="memory-card-preview">${preview}</div>
        ${!memory.unlocked ? `<div class="memory-card-unlock">${t('album.affinityUnlock', { value: String(memory.unlockCondition.value) })}</div>` : ''}
      `;

      if (memory.unlocked) {
        card.addEventListener('click', () => {
          this.showMemoryDetail(npcId, memory.id);
        });
      }

      container.appendChild(card);
    }
  }

  private currentAlbumType: string = 'memories';

  /**
   * 切换相册内容类型（回忆/心声）
   */
  private switchAlbumType(type: string): void {
    this.currentAlbumType = type;

    // ★ 更新标签激活状态 — 显式 remove + add，避免 toggle 行为异常
    document.querySelectorAll('.album-type-tab').forEach(tab => tab.classList.remove('active'));
    document.querySelector(`.album-type-tab[data-type="${type}"]`)?.classList.add('active');

    // 切换显示内容
    const memoriesContainer = document.getElementById('album-memories');
    const reflectionsContainer = document.getElementById('album-reflections');
    const hintEl = document.getElementById('album-hint');

    if (type === 'memories') {
      memoriesContainer?.classList.remove('hidden');
      reflectionsContainer?.classList.add('hidden');
      if (hintEl) hintEl.style.display = 'block';
    } else {
      memoriesContainer?.classList.add('hidden');
      reflectionsContainer?.classList.remove('hidden');
      if (hintEl) hintEl.style.display = 'none';
      // 渲染反思列表
      this.renderAlbumReflections(this.currentAlbumNpcId);
    }
  }

  /**
   * 渲染反思列表（带好感度解锁机制）
   */
  private renderAlbumReflections(npcId: string): void {
    const container = document.getElementById('album-reflections');
    if (!container) return;

    const profile = this.npcMemory.getProfile(npcId);
    const backstoryReflections = this.npcMemory.getBackstoryReflections(npcId);
    const gameReflections = this.npcMemory.getGameReflections(npcId);
    const affinity = this.stats.getAffinity(npcId);

    container.innerHTML = '';

    // 如果没有任何反思
    if (backstoryReflections.length === 0 && gameReflections.length === 0) {
      container.innerHTML = `
        <div class="reflection-empty">
          <div>💭</div>
          <div>${t('album.noReflections', { name: tData(profile?.name) || t('album.her') })}</div>
          <div style="font-size: 12px; margin-top: 8px;">${t('album.reflectionHint')}</div>
        </div>
      `;
      return;
    }

    // ★ 好感度解锁说明
    const unlockHint = document.createElement('div');
    unlockHint.className = 'reflection-unlock-hint';
    unlockHint.innerHTML = `
      <span class="unlock-icon">💕</span>
      <span>${t('album.affinityDisplay', { affinity: String(affinity), status: this.getReflectionUnlockStatus(affinity) })}</span>
    `;
    container.appendChild(unlockHint);

    // 游戏中的反思（最新的在前）
    if (gameReflections.length > 0) {
      const sectionTitle = document.createElement('div');
      sectionTitle.className = 'reflection-section-title';
      sectionTitle.textContent = t('album.recentVoice');
      container.appendChild(sectionTitle);

      // 按时间倒序排列
      const sortedGameRefs = [...gameReflections].sort((a, b) => 
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      for (let i = 0; i < sortedGameRefs.length; i++) {
        const ref = sortedGameRefs[i];
        // ★ 根据好感度决定是否解锁
        const unlockThreshold = this.getReflectionUnlockThreshold(i);
        const isUnlocked = affinity >= unlockThreshold;
        const item = this.createReflectionItem(ref, 'game', isUnlocked, unlockThreshold);
        container.appendChild(item);
      }
    }

    // 背景故事的反思（需要更高好感度）
    if (backstoryReflections.length > 0) {
      const sectionTitle = document.createElement('div');
      sectionTitle.className = 'reflection-section-title';
      sectionTitle.style.marginTop = gameReflections.length > 0 ? '16px' : '0';
      sectionTitle.textContent = t('album.pastSecrets');
      container.appendChild(sectionTitle);

      for (let i = 0; i < backstoryReflections.length; i++) {
        const ref = backstoryReflections[i];
        // ★ 背景故事需要更高好感度解锁（阈值: 40, 50, 60, 70, 80, 90, 最高100）
        const unlockThreshold = this.getBackstoryUnlockThreshold(i);
        const isUnlocked = affinity >= unlockThreshold;
        const item = this.createReflectionItem(ref, 'backstory', isUnlocked, unlockThreshold);
        container.appendChild(item);
      }
    }
  }

  /**
   * 获取游戏中反思的解锁阈值（最近的心声）
   * 阈值范围: 15, 25, 35, 45, 55, 65, 75, 85, 95（最高不超过100）
   */
  private getReflectionUnlockThreshold(index: number): number {
    const thresholds = [15, 25, 35, 45, 55, 65, 75, 85, 95];
    return index < thresholds.length ? thresholds[index] : 95;
  }

  /**
   * 获取背景故事反思的解锁阈值（过去的秘密）
   * 阈值范围: 40, 50, 60, 70, 80, 90, 100（需要更高好感度）
   */
  private getBackstoryUnlockThreshold(index: number): number {
    const thresholds = [40, 50, 60, 70, 80, 90, 100];
    return index < thresholds.length ? thresholds[index] : 100;
  }

  /**
   * 获取解锁状态描述
   */
  private getReflectionUnlockStatus(affinity: number): string {
    if (affinity >= 80) return t('album.unlockStatus80');
    if (affinity >= 60) return t('album.unlockStatus60');
    if (affinity >= 40) return t('album.unlockStatus40');
    if (affinity >= 25) return t('album.unlockStatus25');
    if (affinity >= 15) return t('album.unlockStatus15');
    return t('album.unlockStatus0');
  }

  /**
   * 创建反思项元素（带解锁状态）
   */
  private createReflectionItem(
    reflection: any, 
    type: 'backstory' | 'game',
    isUnlocked: boolean = true,
    unlockThreshold: number = 0
  ): HTMLElement {
    const item = document.createElement('div');
    item.className = `reflection-item ${type} ${isUnlocked ? 'unlocked' : 'locked'}`;

    // 格式化时间
    let timeText = '';
    if (type === 'backstory') {
      timeText = t('album.pastMemory');
    } else {
      timeText = t('album.dayText', { day: String(this.extractDayFromReflectionId(reflection.id)) });
    }

    if (isUnlocked) {
      // ★ 已解锁：显示完整内容
      const confidenceStars = '★'.repeat(Math.round(reflection.confidence * 5)) + 
                             '☆'.repeat(5 - Math.round(reflection.confidence * 5));

      item.innerHTML = `
        <div class="reflection-quote">${tData(reflection.summary)}</div>
        <div class="reflection-meta">
          <span class="reflection-time">📅 ${timeText}</span>
          <span class="reflection-confidence" title="${t('album.impressionLevel')}">${confidenceStars}</span>
        </div>
      `;
    } else {
      // ★ 未解锁：显示模糊内容
      const maskedText = this.maskReflectionText(tData(reflection.summary));
      item.innerHTML = `
        <div class="reflection-locked-icon">🔒</div>
        <div class="reflection-quote masked">${maskedText}</div>
        <div class="reflection-unlock-req">${t('album.affinityUnlock', { value: String(unlockThreshold) })}</div>
      `;
    }

    return item;
  }

  /**
   * 模糊化反思文本
   */
  private maskReflectionText(text: string): string {
    // 只显示前几个字，其余用 ● 替代
    const visibleChars = Math.min(6, Math.floor(text.length * 0.2));
    const visible = text.substring(0, visibleChars);
    const masked = text.substring(visibleChars).replace(/[^\s，。！？、]/g, '●');
    return visible + masked;
  }

  /**
   * 从反思ID中提取天数
   */
  private extractDayFromReflectionId(id: string): number {
    const match = id.match(/day(\d+)/);
    return match ? parseInt(match[1]) : 0;
  }

  /**
   * 显示记忆详情
   */
  private showMemoryDetail(npcId: string, memoryId: string): void {
    const memory = this.npcMemory.getMemoryDetail(npcId, memoryId);
    if (!memory) return;

    const profile = this.npcMemory.getProfile(npcId);
    const panel = document.getElementById('memory-detail-panel');
    const titleEl = document.getElementById('memory-detail-title');
    const cgEl = document.getElementById('memory-cg');
    const textEl = document.getElementById('memory-text');
    const signatureEl = document.getElementById('memory-signature');

    if (!panel || !titleEl || !cgEl || !textEl || !signatureEl) return;

    // 设置标题
    titleEl.textContent = `📖 ${tData(memory.title)}`;

    // CG 图片不显示（避免文字溢出文字框）
    cgEl.innerHTML = '';
    cgEl.classList.remove('has-image');

    // 设置正文
    textEl.textContent = tData(memory.fullText);

    // 设置署名
    signatureEl.textContent = t('album.memorySignature', { name: tData(profile?.name) || '' });

    // 显示面板
    panel.classList.remove('hidden');
  }

  /**
   * 显示记忆解锁动画
   */
  showMemoryUnlockAnimation(npcId: string, memoryId: string): void {
    const memory = this.npcMemory.getMemoryDetail(npcId, memoryId);
    const profile = this.npcMemory.getProfile(npcId);
    if (!memory || !profile) return;

    // 创建解锁动画覆盖层
    const overlay = document.createElement('div');
    overlay.className = 'memory-unlock-overlay';
    overlay.innerHTML = `
      <div class="memory-unlock-card">
        <div class="memory-unlock-icon">💕</div>
        <div class="memory-unlock-title">${t('album.newMemoryUnlock')}</div>
        <div class="memory-unlock-name">${tData(memory.title)}</div>
        <div class="memory-unlock-hint">${t('dialogue.clickAnywhere')}</div>
      </div>
    `;

    document.body.appendChild(overlay);

    // 点击关闭
    overlay.addEventListener('click', () => {
      overlay.remove();
      // 自动打开记忆详情
      this.showMemoryDetail(npcId, memoryId);
    });

    // 3秒后自动关闭
    setTimeout(() => {
      if (overlay.parentNode) {
        overlay.remove();
      }
    }, 5000);
  }

  /**
   * 显示记忆碎片提示
   */
  showMemoryFragmentToast(npcName: string, memoryTitle: string): void {
    const toast = document.createElement('div');
    toast.className = 'memory-fragment-toast';
    toast.innerHTML = t('album.memoryRecall', { npcName: npcName, title: memoryTitle });
    
    document.body.appendChild(toast);

    // 3.5秒后移除
    setTimeout(() => {
      if (toast.parentNode) {
        toast.remove();
      }
    }, 3500);
  }

  private showHistoryPanel(): void {
    const panel = document.getElementById('history-panel');
    const list = document.getElementById('history-list');
    if (!panel || !list) return;

    // 清空列表
    list.innerHTML = '';

    if (this.fullDialogueHistory.length === 0) {
      list.innerHTML = `<div class="history-empty">${t('history.empty')}</div>`;
      panel.classList.remove('hidden');
      return;
    }

    // 按天分组
    let currentDay = -1;
    
    // 从最新到最旧显示（倒序）
    const reversedHistory = [...this.fullDialogueHistory].reverse();
    
    for (const item of reversedHistory) {
      // 添加日期分隔
      if (item.day !== currentDay) {
        currentDay = item.day;
        const dayHeader = document.createElement('div');
        dayHeader.className = 'history-day-header';
        dayHeader.textContent = t('history.dayHeader', { day: String(item.day), slot: item.slot });
        list.appendChild(dayHeader);
      }

      const historyItem = document.createElement('div');
      historyItem.className = `history-item ${item.type}`;

      if (item.type === 'dialogue' && item.speaker) {
        // 对话类型
        const speakerClass = this.getSpeakerClass(item.speaker);
        historyItem.innerHTML = `
          <span class="history-speaker ${speakerClass}">${item.speaker}</span>
          <span class="history-text">${item.text}</span>
        `;
      } else if (item.type === 'innerMonologue') {
        // 内心独白
        historyItem.innerHTML = `
          <span class="history-text">（${item.text}）</span>
        `;
      } else {
        // 旁白
        historyItem.innerHTML = `
          <span class="history-text">${item.text}</span>
        `;
      }

      list.appendChild(historyItem);
    }

    panel.classList.remove('hidden');
    
    // 滚动到顶部（最新记录）
    list.scrollTop = 0;
  }

  /**
   * 根据说话者名字返回CSS类
   */
  private getSpeakerClass(speaker: string): string {
    if (speaker.includes('念安') || speaker.toLowerCase().includes('nianan')) return 'nianan';
    if (speaker.includes('诗韵') || speaker.toLowerCase().includes('shiyu')) return 'shiyu';
    if (speaker.includes('朝露') || speaker.toLowerCase().includes('zhaolu')) return 'zhaolu';
    if (speaker === '你' || speaker === '周承逸' || speaker === '周承远' || speaker === 'You' || speaker === 'Zhou Chengyi' || speaker === 'Zhou Chengyuan') return 'player';
    return '';
  }

  // ===================== 工具 =====================

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

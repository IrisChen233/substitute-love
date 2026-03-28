/**
 * SaveManager - 多档位存档系统（6个存档位）
 * 
 * ★ 使用 IndexedDB 作为主存储，localStorage 作为备份
 * 解决 VAG 重启后存档消失的问题
 */

import { t } from '../i18n/i18n';

const SAVE_PREFIX = 'substitute_love_slot_';
const AUTOSAVE_KEY = 'substitute_love_autosave';
const SETTINGS_KEY = 'substitute_love_settings';
const MAX_SLOTS = 6;

// IndexedDB 配置
const DB_NAME = 'substitute_love_saves';
const DB_VERSION = 1;
const STORE_NAME = 'saves';

export interface SaveSlotInfo {
  slot: number;
  exists: boolean;
  day?: number;
  timeSlot?: string;
  savedAt?: string;      // 存档时间
  playtime?: string;     // 游戏进度描述
  locationName?: string; // 存档时的位置
}

export class SaveManager {
  private db: IDBDatabase | null = null;
  private dbReady: Promise<void>;

  constructor() {
    // 初始化 IndexedDB
    this.dbReady = this.initDB();
  }

  /** 初始化 IndexedDB */
  private initDB(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        
        request.onerror = () => {
          console.warn('⚠️ IndexedDB 初始化失败，将使用 localStorage');
          resolve(); // 不阻塞，降级到 localStorage
        };
        
        request.onsuccess = () => {
          this.db = request.result;
          console.log('✅ IndexedDB 初始化成功');
          // 从 IndexedDB 恢复到 localStorage（如果 localStorage 为空）
          this.syncFromDB();
          resolve();
        };
        
        request.onupgradeneeded = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
      } catch (e) {
        console.warn('⚠️ IndexedDB 不可用，将使用 localStorage');
        resolve();
      }
    });
  }

  /** 从 IndexedDB 同步到 localStorage */
  private async syncFromDB(): Promise<void> {
    if (!this.db) return;
    
    try {
      const transaction = this.db.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();
      
      request.onsuccess = () => {
        const records = request.result;
        for (const record of records) {
          // 只在 localStorage 没有该数据时才同步
          if (!localStorage.getItem(record.key)) {
            localStorage.setItem(record.key, record.value);
            console.log(`📥 从 IndexedDB 恢复存档: ${record.key}`);
          }
        }
      };
    } catch (e) {
      console.warn('同步 IndexedDB 失败:', e);
    }
  }

  /** 保存到 IndexedDB */
  private async saveToIDB(key: string, value: string): Promise<void> {
    await this.dbReady;
    if (!this.db) return;
    
    try {
      const transaction = this.db.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      store.put({ key, value });
    } catch (e) {
      console.warn('保存到 IndexedDB 失败:', e);
    }
  }

  /** 从 IndexedDB 读取 */
  private async loadFromIDB(key: string): Promise<string | null> {
    await this.dbReady;
    if (!this.db) return null;
    
    return new Promise((resolve) => {
      try {
        const transaction = this.db!.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get(key);
        
        request.onsuccess = () => {
          resolve(request.result?.value || null);
        };
        request.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }

  /** 从 IndexedDB 删除 */
  private async deleteFromIDB(key: string): Promise<void> {
    await this.dbReady;
    if (!this.db) return;
    
    try {
      const transaction = this.db.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      store.delete(key);
    } catch (e) {
      console.warn('从 IndexedDB 删除失败:', e);
    }
  }

  /** 将时间段ID转换为显示名称 */
  private getSlotDisplayName(slot: string | undefined): string {
    const slotKeys: Record<string, string> = {
      morning: 'save.slotMorning',
      noon: 'save.slotNoon',
      afternoon: 'save.slotAfternoon',
      evening: 'save.slotEvening',
    };
    const key = slotKeys[slot || ''];
    return key ? t(key) : t('save.slotMorning');
  }

  /** 保存到指定档位（同时保存到 localStorage 和 IndexedDB） */
  saveToSlot(slot: number, data: object): boolean {
    if (slot < 1 || slot > MAX_SLOTS) return false;
    try {
      const saveData = {
        ...data as any,
        _meta: {
          savedAt: new Date().toLocaleString('zh-CN'),
          timestamp: Date.now(),
        }
      };
      const key = SAVE_PREFIX + slot;
      const value = JSON.stringify(saveData);
      
      // 同时保存到两个存储
      localStorage.setItem(key, value);
      this.saveToIDB(key, value); // 异步，不阻塞
      
      console.log(`💾 游戏已保存到档位 ${slot}`);
      return true;
    } catch (e) {
      console.error('保存失败:', e);
      return false;
    }
  }

  /** 从指定档位读取（优先 localStorage，备选 IndexedDB） */
  loadFromSlot(slot: number): object | null {
    if (slot < 1 || slot > MAX_SLOTS) return null;
    try {
      const key = SAVE_PREFIX + slot;
      let raw = localStorage.getItem(key);
      
      // 如果 localStorage 没有，尝试从 IndexedDB 读取
      if (!raw) {
        // 注意：这是同步调用，IndexedDB 是异步的
        // 实际上在 constructor 中已经同步过了
        console.log(`⚠️ localStorage 中没有档位 ${slot}，请稍候...`);
      }
      
      if (raw) return JSON.parse(raw);
    } catch (e) {
      console.error(`读取档位 ${slot} 失败:`, e);
    }
    return null;
  }

  /** 异步从指定档位读取（推荐使用） */
  async loadFromSlotAsync(slot: number): Promise<object | null> {
    if (slot < 1 || slot > MAX_SLOTS) return null;
    try {
      const key = SAVE_PREFIX + slot;
      let raw = localStorage.getItem(key);
      
      // 如果 localStorage 没有，尝试从 IndexedDB 读取
      if (!raw) {
        raw = await this.loadFromIDB(key);
        if (raw) {
          // 同步回 localStorage
          localStorage.setItem(key, raw);
          console.log(`📥 从 IndexedDB 恢复档位 ${slot}`);
        }
      }
      
      if (raw) return JSON.parse(raw);
    } catch (e) {
      console.error(`读取档位 ${slot} 失败:`, e);
    }
    return null;
  }

  /** 删除指定档位（同时从两个存储删除） */
  deleteSlot(slot: number): void {
    if (slot < 1 || slot > MAX_SLOTS) return;
    const key = SAVE_PREFIX + slot;
    localStorage.removeItem(key);
    this.deleteFromIDB(key); // 异步
  }

  /** 获取所有档位的摘要信息 */
  getAllSlotInfo(): SaveSlotInfo[] {
    const slots: SaveSlotInfo[] = [];
    for (let i = 1; i <= MAX_SLOTS; i++) {
      const raw = localStorage.getItem(SAVE_PREFIX + i);
      if (raw) {
        try {
          const data = JSON.parse(raw);
          // 注意：TimeSystem.serialize() 返回的是 currentDay 和 currentSlot
          const day = data.time?.currentDay || 1;
          const slotName = this.getSlotDisplayName(data.time?.currentSlot);
          slots.push({
            slot: i,
            exists: true,
            day: day,
            timeSlot: slotName,
            savedAt: data._meta?.savedAt || t('save.unknownTime'),
            playtime: t('save.playtime', { day: String(day), slot: slotName }),
            locationName: data.currentLocationId || t('save.unknownLocation'),
          });
        } catch {
          slots.push({ slot: i, exists: true, savedAt: t('save.corrupted') });
        }
      } else {
        slots.push({ slot: i, exists: false });
      }
    }
    return slots;
  }

  /** 检查某档位是否有存档 */
  hasSlot(slot: number): boolean {
    return localStorage.getItem(SAVE_PREFIX + slot) !== null;
  }

  /** 自动存档（覆盖式，同时保存到两个存储） */
  autoSave(data: object): void {
    try {
      const saveData = {
        ...data as any,
        _meta: {
          savedAt: new Date().toLocaleString('zh-CN'),
          timestamp: Date.now(),
          isAutosave: true,
        }
      };
      const value = JSON.stringify(saveData);
      localStorage.setItem(AUTOSAVE_KEY, value);
      this.saveToIDB(AUTOSAVE_KEY, value); // 异步备份
    } catch (e) {
      console.error('自动存档失败:', e);
    }
  }

  /** 读取自动存档 */
  loadAutoSave(): object | null {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {
      console.error('读取自动存档失败:', e);
    }
    return null;
  }

  /** 异步读取自动存档（推荐） */
  async loadAutoSaveAsync(): Promise<object | null> {
    try {
      let raw = localStorage.getItem(AUTOSAVE_KEY);
      
      // 如果 localStorage 没有，尝试从 IndexedDB 读取
      if (!raw) {
        raw = await this.loadFromIDB(AUTOSAVE_KEY);
        if (raw) {
          localStorage.setItem(AUTOSAVE_KEY, raw);
          console.log('📥 从 IndexedDB 恢复自动存档');
        }
      }
      
      if (raw) return JSON.parse(raw);
    } catch (e) {
      console.error('读取自动存档失败:', e);
    }
    return null;
  }

  /** 是否有自动存档 */
  hasAutoSave(): boolean {
    return localStorage.getItem(AUTOSAVE_KEY) !== null;
  }

  /** 异步检查是否有自动存档 */
  async hasAutoSaveAsync(): Promise<boolean> {
    if (localStorage.getItem(AUTOSAVE_KEY)) return true;
    const idbData = await this.loadFromIDB(AUTOSAVE_KEY);
    return idbData !== null;
  }

  /** 获取自动存档信息 */
  getAutoSaveInfo(): SaveSlotInfo | null {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      // 注意：TimeSystem.serialize() 返回的是 currentDay 和 currentSlot
      const day = data.time?.currentDay || 1;
      const slotName = this.getSlotDisplayName(data.time?.currentSlot);
      return {
        slot: 0,
        exists: true,
        day: day,
        timeSlot: slotName,
        savedAt: data._meta?.savedAt || t('save.unknownTime'),
        playtime: t('save.playtime', { day: String(day), slot: slotName }),
        locationName: data.currentLocationId || t('save.unknownLocation'),
      };
    } catch {
      return null;
    }
  }

  // ===== 兼容旧版 =====

  /** 兼容旧版：检查是否有任何存档（含自动存档） */
  hasSave(): boolean {
    if (this.hasAutoSave()) return true;
    for (let i = 1; i <= MAX_SLOTS; i++) {
      if (this.hasSlot(i)) return true;
    }
    return false;
  }

  /** 异步检查是否有任何存档（推荐，会检查 IndexedDB） */
  async hasSaveAsync(): Promise<boolean> {
    // 先检查 localStorage
    if (this.hasSave()) return true;
    
    // 再检查 IndexedDB
    await this.dbReady;
    if (!this.db) return false;
    
    return new Promise((resolve) => {
      try {
        const transaction = this.db!.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.count();
        
        request.onsuccess = () => {
          if (request.result > 0) {
            // 有数据，同步到 localStorage
            this.syncFromDB();
            resolve(true);
          } else {
            resolve(false);
          }
        };
        request.onerror = () => resolve(false);
      } catch (e) {
        resolve(false);
      }
    });
  }

  /** 兼容旧版的保存（实际是自动存档） */
  saveGame(data: object): void {
    this.autoSave(data);
  }

  /** 兼容旧版的读取（优先自动存档） */
  loadGame(): object | null {
    return this.loadAutoSave();
  }

  // ===== 设置 =====

  saveSettings(settings: object): void {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }

  loadSettings(): object | null {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return null;
  }
}

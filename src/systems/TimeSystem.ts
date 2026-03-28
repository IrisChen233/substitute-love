/**
 * TimeSystem - 30天日程模拟时间系统
 * 管理游戏日期、时段、天气和阶段
 */

import { t } from '../i18n/i18n';

export type TimeSlot = 'morning' | 'afternoon' | 'evening';
export type Weather = 'sunny' | 'cloudy' | 'rainy';
export type DayOfWeek = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type Phase = 'survival' | 'icebreak' | 'deepening' | 'decision';

export interface DayState {
  day: number;
  slot: TimeSlot;
  weather: Weather;
  dayOfWeek: DayOfWeek;
  phase: Phase;
  isWeekend: boolean;
}

function getSlotName(slot: TimeSlot): string {
  const keys: Record<TimeSlot, string> = { morning: 'time.morning', afternoon: 'time.afternoon', evening: 'time.evening' };
  return t(keys[slot]);
}

function getWeatherDisplayName(w: Weather): string {
  const keys: Record<Weather, string> = { sunny: 'weather.sunny', cloudy: 'weather.cloudy', rainy: 'weather.rainy' };
  return t(keys[w]);
}

function getDowDisplayName(d: DayOfWeek): string {
  const keys: Record<DayOfWeek, string> = { mon: 'dow.mon', tue: 'dow.tue', wed: 'dow.wed', thu: 'dow.thu', fri: 'dow.fri', sat: 'dow.sat', sun: 'dow.sun' };
  return t(keys[d]);
}

const WEATHER_CYCLE: Weather[] = ['sunny', 'sunny', 'cloudy', 'sunny', 'rainy', 'cloudy', 'sunny'];

export class TimeSystem {
  private currentDay: number = 1;
  private currentSlot: TimeSlot = 'morning';
  private weatherMap: Map<number, Weather> = new Map();
  private totalDays: number = 30;

  constructor() {
    this.generateWeather();
  }

  private generateWeather(): void {
    for (let d = 1; d <= this.totalDays; d++) {
      const base = WEATHER_CYCLE[(d - 1) % 7];
      // 添加一点随机性
      if (Math.random() < 0.2) {
        const weathers: Weather[] = ['sunny', 'cloudy', 'rainy'];
        this.weatherMap.set(d, weathers[Math.floor(Math.random() * 3)]);
      } else {
        this.weatherMap.set(d, base);
      }
    }
  }

  getState(): DayState {
    return {
      day: this.currentDay,
      slot: this.currentSlot,
      weather: this.weatherMap.get(this.currentDay) || 'sunny',
      dayOfWeek: this.getDayOfWeek(this.currentDay),
      phase: this.getPhase(this.currentDay),
      isWeekend: this.isWeekend(this.currentDay),
    };
  }

  getDayOfWeek(day: number): DayOfWeek {
    const dows: DayOfWeek[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    return dows[(day - 1) % 7];
  }

  getPhase(day: number): Phase {
    if (day <= 5) return 'survival';
    if (day <= 10) return 'icebreak';
    if (day <= 20) return 'deepening';
    return 'decision';
  }

  isWeekend(day: number): boolean {
    const dow = this.getDayOfWeek(day);
    return dow === 'sat' || dow === 'sun';
  }

  advanceSlot(): boolean {
    const slots: TimeSlot[] = ['morning', 'afternoon', 'evening'];
    const idx = slots.indexOf(this.currentSlot);
    if (idx < slots.length - 1) {
      this.currentSlot = slots[idx + 1];
      return false; // 没有进入新的一天
    }
    return true; // 需要推进到下一天
  }

  advanceDay(): boolean {
    if (this.currentDay >= this.totalDays) return false; // 游戏结束
    this.currentDay++;
    this.currentSlot = 'morning';
    return true;
  }

  getCurrentDay(): number { return this.currentDay; }
  getCurrentSlot(): TimeSlot { return this.currentSlot; }
  getTotalDays(): number { return this.totalDays; }
  isGameOver(): boolean { return this.currentDay > this.totalDays; }

  getSlotName(): string { return getSlotName(this.currentSlot); }
  getWeatherName(): string { return getWeatherDisplayName(this.weatherMap.get(this.currentDay) || 'sunny'); }
  getDayOfWeekName(): string { return getDowDisplayName(this.getDayOfWeek(this.currentDay)); }
  getPhaseName(): string {
    const keys: Record<Phase, string> = {
      survival: 'phase.survival', icebreak: 'phase.icebreak',
      deepening: 'phase.deepening', decision: 'phase.decision',
    };
    return t(keys[this.getPhase(this.currentDay)]);
  }

  setDay(day: number): void { this.currentDay = day; }
  setSlot(slot: TimeSlot): void { this.currentSlot = slot; }

  serialize(): object {
    return {
      currentDay: this.currentDay,
      currentSlot: this.currentSlot,
      weatherMap: Object.fromEntries(this.weatherMap),
    };
  }

  deserialize(data: any): void {
    this.currentDay = data.currentDay;
    this.currentSlot = data.currentSlot;
    if (data.weatherMap) {
      this.weatherMap = new Map(Object.entries(data.weatherMap).map(([k, v]) => [Number(k), v as Weather]));
    }
  }
}

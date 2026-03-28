import { Game } from './game/Game';
import { initLocale } from './i18n/i18n';
import './styles/main.css';

// 初始化语言设置（从 localStorage 读取）
initLocale();

const game = new Game();
game.init();

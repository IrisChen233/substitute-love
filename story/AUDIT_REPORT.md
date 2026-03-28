# main_events.json 审计报告

**审计日期**: 2025-02-10  
**文件**: `playgrounds/substitute_love/story/main_events.json`

---

## 1. 30天事件覆盖情况

### 缺失的天数
- **Day 19**: 没有任何剧情事件
  - Day 18 有 `day18_evening_brother_clue`（哥哥的线索）
  - Day 20 有 `day20_morning_final_exam`（期末考试）
  - Day 19 完全空白，玩家可能只有行动选择，无主线推进

### 有事件的天数（29天）
Days 1-18, 20-30 均有至少一个事件。

### 备注
游戏设计可能有意让 Day 19 作为「缓冲日」，仅通过行动选择推进。若希望 30 天均有主线事件，建议补充 Day 19 的剧情。

---

## 2. 条件中引用但从未设置的 Flag

**结论：无**。所有在 `condition` 中引用的 flag 均有对应设置来源：

| Flag | 引用位置 | 设置位置 |
|------|----------|----------|
| accepted_river | day4_afternoon_riverside | day4_morning_memory（选项 0 或 2） |
| wore_bracelet | day10_morning_bracelet, day27 | day9_evening_gift（选项 0） |
| return_bracelet | day10_afternoon_return | day9_evening_gift（选项 2） |
| help_shiyu_study | day13_afternoon_study_session | day12_afternoon_shiyu_study（选项 0） |
| confessed_to_shiyu | day23 freeDialogue | day23（选项 0） |
| confess_to_nianan | day25_truth | day22（选项 2） |
| brother_returned | day30 endingBranch SE_brother | day29（事件级 flag） |
| supported_brother | day30 endingBranch SE_brother | day29（选项 2） |
| brother_contact (unlock) | day29 | day18（unlocks） |

---

## 3. 重复的 Event ID

**结论：无**。52 个事件的 ID 均唯一。

---

## 4. Slot 值有效性

**结论：全部有效**。所有事件的 `slot` 均为 `game_config.json` 中定义的合法值之一：
- `morning`
- `afternoon`
- `evening`

---

## 5. freeDialogue 中引用不存在的 npcId

**结论：无**。所有 freeDialogue 的 `npcId` 均为有效角色：
- `lin_shiyu` ✓
- `shen_zhaolu` ✓
- `zhou_nianan` ✓

---

## 6. npcMemorySync 与场景内容一致性

**检查结果：基本一致**，存在少量语义模糊：

| 事件 | npcId | 摘要 | 评价 |
|------|-------|------|------|
| day9_evening_gift | zhou_nianan | 生日送手链和信 | ✓ 与场景一致 |
| day10_morning_bracelet | zhou_nianan | 承远戴上手链 | ✓ 一致 |
| day10_morning_bracelet | lin_shiyu | 观察到周承远戴手链 | ✓ 一致 |
| day10_afternoon_return | zhou_nianan | 承远归还手链 | ✓ 一致 |

**建议**：day9_evening_gift 的 npcMemorySync 在玩家选择「归还手链」或「收好不戴」时仍会同步，可能导致念安记忆中「送出手链」与实际结果不符。若需精确，可考虑为 npcMemorySync 增加 `condition`。

---

## 7. 断裂引用与实现问题

### 7.1 freeDialogue 的 `selectedOption` 条件未被正确校验

**问题**：`StoryEngine.checkCondition()` 不支持 `selectedOption`，但多个 freeDialogue 依赖该条件：

| 事件 | freeDialogue 条件 | 预期行为 | 实际行为 |
|------|-------------------|----------|----------|
| day2_afternoon_lunch | `selectedOption: 0` | 仅接受午餐时触发 | **始终触发** |
| day7_afternoon_library | `selectedOption: [0, 2]` | 仅关心/递纸巾时触发 | **始终触发** |
| day11_morning_zhaolu_evidence | `selectedOption: [1, 2]` | 仅对峙/试探时触发 | **始终触发** |
| day15_afternoon_confession_hint | `selectedOption: 2` | 仅「我送你回去」时触发 | **始终触发** |

**原因**：`Game.ts` 中 freeDialogue 仅调用 `this.story.checkCondition()`，而 `checkCondition` 未处理 `selectedOption`，因此这些条件被忽略。

**建议**：在 `Game.ts` 中，在调用 `checkCondition` 前单独处理 `selectedOption`，或扩展 `checkCondition` 支持 `selectedOption`（需传入 `lastSelectedOptionIndex`）。

### 7.2 day2_afternoon_lunch 的 `selectedOption` 类型

`"condition": { "selectedOption": 0 }` 使用数字，而 `playScene` 中 `allowedIndices.includes()` 假定 `selectedOption` 为数组。若引擎对单值做 `Array.isArray` 判断并包装为 `[0]`，则无问题；否则可能需要在 JSON 中统一为 `[0]`。

### 7.3 day4_morning_memory 时间与 slot 不一致

- **slot**: `morning`
- **场景文本**: 「午休时间，周念安拉住了你的袖子」
- 午休通常对应 afternoon，与 morning 冲突。

**建议**：要么将 slot 改为 `afternoon`，要么将场景描述改为早晨（如「早晨到教室后」）。

---

## 8. 其他发现

### 8.1 phase 命名不一致

- `game_config.json` 中 phase id 为 `icebreak`
- `main_events.json` 中 `day6_morning_phase2` 的 `unlocks` 为 `phase2_icebreaker`
- 若 `unlocks` 与 phase 系统强绑定，需确认 `phase2_icebreaker` 与 `icebreak` 的对应关系。

### 8.2 选项未设置 flag 的潜在问题

`day8_morning_zhaolu_trap` 中选项 0 和 1 设置了 `guessed_li`、`guessed_wang`，但后续剧情和条件中未见引用，仅为场景内 `selectedOption` 使用，属设计选择，无错误。

---

## 9. 总结

| 检查项 | 结果 | 严重程度 |
|--------|------|----------|
| 30 天覆盖 | Day 19 无事件 | 低 |
| Flag 引用 | 无断裂 | - |
| 重复 ID | 无 | - |
| Slot 值 | 全部有效 | - |
| freeDialogue npcId | 全部有效 | - |
| npcMemorySync | 基本一致 | 低 |
| selectedOption 条件 | 未生效 | **高** |
| day4 时间矛盾 | 存在 | 中 |

**优先修复建议**：
1. 实现 freeDialogue 的 `selectedOption` 条件校验逻辑。
2. 修正 day4_morning_memory 的 slot 或场景描述。
3. 视需求补充 Day 19 的剧情事件。

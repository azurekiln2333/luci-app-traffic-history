#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""受控中文 linter：只查机械可判的中文写作规则。

工具只读取文本。工具只报告机械规则的检查结果。工具不改写正文。

用法：
    python scripts/ste-lint-zh.py 文件...
    python scripts/ste-lint-zh.py --selftest
    python scripts/ste-lint-zh.py --json 文件...
    python scripts/ste-lint-zh.py --instructions 文件...   # 另查指令句长度
    python scripts/ste-lint-zh.py --max-chars 30 文件...
    python scripts/ste-lint-zh.py --baseline 5 文件...
    python scripts/ste-lint-zh.py --disable vague-word 文件...
    python scripts/ste-lint-zh.py --list-rules

硬违规（hard）超过 --baseline 时退出码为 1。建议类（advisory）只报告。
情态词（可能 / 也许 / 大概 / 倾向于 / 或许）永不标记：置信度是内容，
不是风格。围栏代码块、行内代码、URL 与 Markdown 链接不参与检查。
中文 Markdown 正文（标题、列表、表格、引用）全部检查，不会静默跳过。
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

HARD = "hard"
ADVISORY = "advisory"

RULE_SEVERITY: Dict[str, str] = {
    "semicolon": HARD,
    "long-sentence": HARD,
    "nominalization": HARD,
    "marketing-adjective": HARD,
    "empty-phrase": HARD,
    "synonym-rotation": HARD,
    "instruction-long": HARD,
    "passive-voice": ADVISORY,
    "compound-aspect": ADVISORY,
    "vague-word": ADVISORY,
    "halfwidth-punct": ADVISORY,
    "dash-join": ADVISORY,
}
RULE_ORDER: List[str] = list(RULE_SEVERITY)

# ---------------------------------------------------------------- 词表（简繁双写）

MARKETING_WORDS: Tuple[str, ...] = (
    "无缝", "無縫", "强大", "強大", "赋能", "賦能", "闭环", "閉環",
    "极致", "極致", "丝滑", "絲滑", "一站式", "全方位", "颠覆", "顛覆",
    "领先", "領先", "顶级", "頂級", "沉浸式", "智能化", "黑科技",
    "革命性", "独创", "獨創", "完美", "极速", "極速", "超强", "超強",
    "极致体验", "極致體驗", "降维打击", "降維打擊",
)

EMPTY_PHRASES: Tuple[str, ...] = (
    "需要注意的是", "值得一提的是", "众所周知", "眾所周知",
    "不难看出", "不難看出", "不言而喻",
    "在一定程度上", "某种意义上", "某種意義上",
    "从某种角度", "從某種角度", "综上所述", "綜上所述",
    "显而易见", "顯而易見", "毋庸置疑", "总的来说", "總的來說",
)

# 虚动词 + 动作名词：改成单个动词。
NOMINALIZATION_RE = re.compile(
    r"(进行|進行|作出|加以|予以|给予|給予|开展|開展)(一[下个次些個次些])?"
    r"[^，。！？；、\s]{0,6}?"
    r"(分析|检查|檢查|处理|處理|优化|優化|验证|驗證|评估|評估|讨论|討論|说明|說明|"
    r"调整|調整|改造|升级|升級|计算|計算|统计|統計|测试|測試|"
    r"梳理|比对|比對|排查|确认|確認|审核|審核|复盘|復盤|治理|维护|維護|修复|修復|"
    r"部署|设计|設計|规划|規劃|调研|調研|探索|实践|實踐|尝试|嘗試)"
)

PASSIVE_RE = re.compile(r"被[^，。！？；\s]{0,6}")
COMPOUND_ASPECT_RE = re.compile(
    r"((已经|已經)[^，。！？；]{0,10}[了过過]|正在[^，。！？；]{0,8}[中着著])"
)
VAGUE_RE = re.compile(
    r"(相关|相關|有关|有關|若干|一些|适当|適當|酌情|必要时|必要時|"
    r"等等|之类|之類|大致|差不多|一定程度)"
)
HALFWIDTH_RE = re.compile(r"(?<=[\u4e00-\u9fff])[,;:!?](?=[\u4e00-\u9fff])")
DASH_JOIN_RE = re.compile(r"——")
SEMICOLON_RE = re.compile(r"[；;]")

# 同义轮换：同一文档出现两个以上成员，视为同义轮换。简繁各写一份。
SYNONYM_GROUPS: Tuple[Tuple[str, ...], ...] = (
    ("用户", "用戶", "客户", "客戶", "使用者", "终端用户", "終端用戶"),
    ("删除", "刪除", "移除", "清除", "删掉", "刪掉"),
    ("检查", "檢查", "校验", "校驗", "核对", "核對", "核查"),
    ("创建", "創建", "新建", "建立", "生成"),
    ("错误", "錯誤", "异常", "異常", "报错", "報錯", "故障"),
    ("配置", "设置", "設置", "设定", "設定"),
    ("显示", "顯示", "展示", "呈现", "呈現"),
    ("运行", "運行", "执行", "執行"),
    ("保存", "存储", "儲存"),
    ("修改", "更改", "变更", "變更"),
)

# 中文无词边界，命中后挡掉像别的词的后缀：客户端≠客户，检查点≠检查。
SYNONYM_BLOCKED_SUFFIX: Dict[str, Tuple[str, ...]] = {
    "用户": ("名",), "用戶": ("名",),
    "客户": ("端",), "客戶": ("端",),
    "检查": ("点",), "檢查": ("點",),
    "创建": ("时间",), "創建": ("時間",),
    "生成": ("式",),
    "显示": ("器",), "顯示": ("器",),
    "运行": ("时",), "運行": ("時",),
    "错误": ("码",), "錯誤": ("碼",),
}

# 指令句识别：句首出现这些词，按「程序步骤」检验长度。
INSTRUCTION_LEADS: Tuple[str, ...] = (
    "請", "请", "點選", "点选", "點擊", "点击", "執行", "运行", "運行",
    "安裝", "安装", "保存", "開啟", "開啟", "打開", "打开", "進入", "进入",
    "匯入", "导入", "匯出", "导出", "備份", "备份", "複製", "复制",
    "檢查", "检查", "確認", "确认",
    "刪除", "删除", "修改", "選擇", "选择", "輸入", "输入", "停止",
    "啟動", "启动", "重新", "不要", "勿", "請勿", "編輯", "编辑",
)

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
TOKEN_RE = re.compile(r"[A-Za-z0-9_]+")
SENT_END_RE = re.compile(r"[。！？!?]+")
MASK_RE = re.compile(r"`[^`\n]*`|https?://\S+|\[[^\]]*\]\([^)]*\)")
LIST_MARK_RE = re.compile(r"^(\s*(?:#{1,6}|[-*+]|\d{1,3}[.)]|>)\s+)")


@dataclass
class Options:
    max_chars: int = 40
    baseline: int = 0
    disabled: frozenset = frozenset()
    instructions: bool = False
    instruction_chars: int = 25


@dataclass
class Finding:
    path: str
    line: int
    col: int
    rule: str
    severity: str
    message: str
    match: str

    def as_dict(self) -> dict:
        return {
            "path": self.path, "line": self.line, "col": self.col,
            "rule": self.rule, "severity": self.severity,
            "message": self.message, "match": self.match,
        }

    def render(self) -> str:
        return f"{self.path}:{self.line}:{self.col} {self.rule}: {self.message} [{self.match}]"


def count_chars(text: str) -> int:
    """一个汉字算 1，一段连续拉丁字母或数字算 1。"""
    return len(CJK_RE.findall(text)) + len(TOKEN_RE.findall(text))


def mask_line(line: str) -> str:
    """把行内代码、URL、Markdown 链接替换成等长空格。"""
    chars = list(line)
    for match in MASK_RE.finditer(line):
        for index in range(match.start(), match.end()):
            chars[index] = " "
    return "".join(chars)


def split_cells(line: str) -> List[Tuple[int, str]]:
    cells: List[Tuple[int, str]] = []
    start = 0
    for index, char in enumerate(line):
        if char == "|":
            cells.append((start, line[start:index]))
            start = index + 1
    cells.append((start, line[start:]))
    return cells


def _sentences(text: str, base: int, line_no: int):
    start = 0
    for match in SENT_END_RE.finditer(text):
        end = match.end()
        yield line_no, text[start:end], base + start
        start = end
    if text[start:].strip():
        yield line_no, text[start:], base + start


def iter_body_sentences(text: str):
    """逐句产出中文正文。跳过围栏代码，剥掉列表标记，按表格单元格切分。"""
    in_fence = False
    for line_no, raw in enumerate(text.splitlines(), 1):
        stripped = raw.strip()
        if stripped.startswith("```") or stripped.startswith("~~~"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        line = mask_line(raw)
        for cell_start, cell in split_cells(line):
            mark = LIST_MARK_RE.match(cell)
            skip = mark.end() if mark else (len(cell) - len(cell.lstrip()))
            body = cell[skip:]
            if not body.strip():
                continue
            yield from _sentences(body, cell_start + skip, line_no)


def member_positions(text: str, member: str) -> List[int]:
    blocked = SYNONYM_BLOCKED_SUFFIX.get(member, ())
    positions: List[int] = []
    start = 0
    while True:
        index = text.find(member, start)
        if index < 0:
            return positions
        tail = text[index + len(member):]
        if not any(tail.startswith(suffix) for suffix in blocked):
            positions.append(index)
        start = index + len(member)


def is_instruction(sentence: str) -> bool:
    body = sentence.lstrip(" \t-*+>0123456789.)")
    return body.startswith(INSTRUCTION_LEADS)


def check_sentence(sentence: str, offset: int, line_no: int, path: str,
                   opts: Options) -> List[Finding]:
    findings: List[Finding] = []
    if not sentence.strip():
        return findings

    def add(rule: str, message: str, match_text: str, rel: int) -> None:
        if rule in opts.disabled:
            return
        findings.append(Finding(path, line_no, offset + rel + 1, rule,
                                RULE_SEVERITY[rule], message, match_text))

    for match in SEMICOLON_RE.finditer(sentence):
        add("semicolon", "分号把两件事塞进一句。拆成两句。", match.group(0), match.start())

    length = count_chars(sentence)
    if length > opts.max_chars:
        add("long-sentence",
            f"句子 {length} 字，上限 {opts.max_chars}。拆开或删信息。",
            f"{length} 字", 0)
    if opts.instructions and length > opts.instruction_chars and is_instruction(sentence):
        add("instruction-long",
            f"指令 {length} 字，上限 {opts.instruction_chars}。保留一个动作。",
            f"{length} 字", 0)

    for match in NOMINALIZATION_RE.finditer(sentence):
        add("nominalization",
            f"虚动词加名词「{match.group(0)}」。直接用动词。",
            match.group(0), match.start())

    for word in MARKETING_WORDS:
        start = sentence.find(word)
        if start >= 0:
            add("marketing-adjective",
                "营销形容词。删掉，或换成可测量的说法。", word, start)

    for phrase in EMPTY_PHRASES:
        start = sentence.find(phrase)
        if start >= 0:
            add("empty-phrase", "套话。删掉，直接说事。", phrase, start)

    for match in PASSIVE_RE.finditer(sentence):
        add("passive-voice",
            "被动语态。说清施事，改用主动。", match.group(0), match.start())

    for match in COMPOUND_ASPECT_RE.finditer(sentence):
        add("compound-aspect",
            "复合体貌。简单体貌够用就简化。", match.group(0), match.start())

    for match in VAGUE_RE.finditer(sentence):
        add("vague-word", "含糊词。给出数量、范围或条件。", match.group(0), match.start())

    for match in HALFWIDTH_RE.finditer(sentence):
        add("halfwidth-punct", "中文句里的半角标点。换成全角。", match.group(0), match.start())

    for match in DASH_JOIN_RE.finditer(sentence):
        add("dash-join", "破折号连接。通常说明这句该拆。", match.group(0), match.start())

    return findings


def analyze(text: str, path: str = "<stdin>", opts: Optional[Options] = None) -> List[Finding]:
    o = opts or Options()
    findings: List[Finding] = []
    rotation: Dict[int, Dict[str, List[int]]] = {}

    for line_no, sentence, offset in iter_body_sentences(text):
        findings.extend(check_sentence(sentence, offset, line_no, path, o))
        if "synonym-rotation" in o.disabled:
            continue
        for group_index, group in enumerate(SYNONYM_GROUPS):
            for member in group:
                positions = member_positions(sentence, member)
                if not positions:
                    continue
                entry = rotation.setdefault(group_index, {}).setdefault(
                    member, [line_no, offset + positions[0] + 1, 0])
                entry[2] += len(positions)

    for group_index, members in sorted(rotation.items()):
        if len(members) < 2:
            continue
        group = SYNONYM_GROUPS[group_index]
        keeper = max(members.items(),
                     key=lambda item: (item[1][2], -group.index(item[0])))[0]
        found = "、".join(f"{name}×{data[2]}" for name, data in members.items())
        for member, (line_no, col, _count) in sorted(members.items(),
                                                     key=lambda item: item[1][:2]):
            if member == keeper:
                continue
            findings.append(Finding(
                path, line_no, col, "synonym-rotation", RULE_SEVERITY["synonym-rotation"],
                f"同义轮换：{found} 混用。定一个名字全篇用它，建议「{keeper}」。", member))

    findings.sort(key=lambda f: (f.line, f.col, RULE_ORDER.index(f.rule)))
    return findings


def summarize(findings: Sequence[Finding], text: str, baseline: int) -> str:
    hard = sum(1 for f in findings if f.severity == HARD)
    advisory = len(findings) - hard
    total = count_chars(text)
    rate = (len(findings) / total * 100) if total else 0.0
    return (f"共 {len(findings)} 处（硬违规 {hard}，建议 {advisory}，"
            f"baseline {baseline}），{total} 字，每 100 字 {rate:.1f} 处\n"
            "情态（可能 / 也许 / 大概 / 倾向于）永不标记：置信度是内容。")


def run(paths: Sequence[str], opts: Options, as_json: bool, stream) -> int:
    if paths:
        sources = []
        for path in paths:
            try:
                with open(path, "r", encoding="utf-8") as handle:
                    sources.append((path, handle.read()))
            except OSError as error:
                stream.write(f"{path}: 读不到文件：{error}\n")
                return 2
    else:
        # 管道输入按 UTF-8 解码，避免 Windows 用本地编码把中文读成乱码。
        if hasattr(sys.stdin, "buffer"):
            sources = [("<stdin>", sys.stdin.buffer.read().decode("utf-8", "replace"))]
        else:
            sources = [("<stdin>", sys.stdin.read())]

    all_findings: List[Finding] = []
    combined: List[str] = []
    for path, text in sources:
        combined.append(text)
        findings = analyze(text, path, opts)
        all_findings.extend(findings)
        if not as_json:
            for finding in findings:
                stream.write(finding.render() + "\n")
            hard = sum(1 for f in findings if f.severity == HARD)
            state = "超过" if hard > opts.baseline else "未超过"
            stream.write(f"→ {path}: 硬违规 {hard} 处，{state} baseline {opts.baseline}\n")
        # 不静默忽略中文正文：正文有汉字却一句没读到，就报警。
        body = "".join(sentence for _, sentence, _ in iter_body_sentences(text))
        if CJK_RE.search(text) and not body.strip():
            stream.write(f"{path}: 警告：检测到中文，但正文未读到句子。\n", )

    if as_json:
        stream.write(json.dumps([f.as_dict() for f in all_findings],
                                ensure_ascii=False, indent=2))
        stream.write("\n")
    else:
        stream.write(summarize(all_findings, "\n".join(combined), opts.baseline) + "\n")

    hard_total = sum(1 for f in all_findings if f.severity == HARD)
    return 1 if hard_total > opts.baseline else 0


def run_quiet(text: str, opts: Options) -> int:
    original = sys.stdin
    sys.stdin = io.StringIO(text)
    try:
        return run([], opts, False, io.StringIO())
    finally:
        sys.stdin = original


def selftest() -> int:
    failures: List[str] = []
    clean = Options()

    def rules(text: str, opts: Options = clean) -> List[str]:
        return [finding.rule for finding in analyze(text, "<selftest>", opts)]

    def check(name: str, condition: bool, detail: str = "") -> None:
        if condition:
            print(f"  ok   {name}")
        else:
            failures.append(f"{name} {detail}")
            print(f"  FAIL {name} {detail}")

    print("受控中文 linter 自检：")
    # 简体基础规则
    check("干净文本无发现", rules("打开配置文件。读取第三行。把结果写入日志。") == [])
    check("情态永不标记（可能）", rules("请求可能已失败。") == [])
    check("情态永不标记（也许/大概）", rules("也许稍后再试。大概明天完成。") == [])
    check("代码块里的分号不算", rules("```\n先开票；再发货\n```") == [])
    check("行内代码被屏蔽", rules("用 `a；b` 分隔即可。") == [])
    check("分号判硬违规", "semicolon" in rules("先开票；再发货。"))
    check("名词化判硬违规", "nominalization" in rules("我们需要对日志进行分析。"))
    check("营销形容词各命中一次",
          rules("这是一款无缝又强大的工具。").count("marketing-adjective") == 2)
    check("套话判硬违规", "empty-phrase" in rules("需要注意的是，缓存会过期。"))
    check("超长句判硬违规", "long-sentence" in rules("把" + "很长的说明" * 9 + "写完了。"))
    check("同义轮换判硬违规", "synonym-rotation" in rules("用户登录。用户退出。客户付款。"))
    check("单一用词不报轮换", "synonym-rotation" not in rules("用户登录。用户退出。用户付款。"))
    check("后缀挡住假命中（客户端≠客户）",
          "synonym-rotation" not in rules("客户端版本过旧。客户端重试。用户登录。"))
    check("被动语态是建议类", "passive-voice" in rules("日志被清空了。"))
    check("被动语态建议不改退出判定",
          all(f.severity == ADVISORY for f in analyze("日志被清空了。", "<selftest>", clean)))
    check("含糊词是建议类", "vague-word" in rules("在必要时做适当调整。"))
    check("列表标记被剥掉", rules("- 打开文件。\n- 读取第三行。") == [])
    check("表格单元格分别检查", "semicolon" in rules("| 甲 | 先开票；再发货 |"))
    check("--max-chars 收紧后长句被判",
          "long-sentence" in rules("读取配置并写入日志。", Options(max_chars=5)))
    check("disable 关得掉规则",
          "semicolon" not in rules("先开票；再发货。", Options(disabled=frozenset({"semicolon"}))))
    check("baseline 容忍硬违规", run_quiet("先开票；再发货。\n", Options(baseline=1)) == 0)
    check("baseline 不足时退出码 1", run_quiet("先开票；再发货。\n", Options(baseline=0)) == 1)

    # 繁體规则：词表简繁双写后，繁体文本也要机械命中。
    check("繁體：分號判硬違規", "semicolon" in rules("先開票；再發貨。"))
    check("繁體：名詞化判硬違規", "nominalization" in rules("我們需要對日誌進行分析。"))
    check("繁體：行銷形容詞各命中一次",
          rules("這是一款無縫又強大的工具。").count("marketing-adjective") == 2)
    check("繁體：套話判硬違規", "empty-phrase" in rules("眾所周知，快取會過期。"))
    check("繁體：超長句判硬違規",
          "long-sentence" in rules("把" + "很長的說明" * 9 + "寫完了。"))
    check("繁體：含糊詞是建議類", "vague-word" in rules("在必要時做適當調整。"))
    check("繁體：複合體貌是建議類", "compound-aspect" in rules("任務已經完成了。"))
    check("繁體：同義輪換判硬違規", "synonym-rotation" in rules("檢查日誌。核對日誌。"))
    check("繁體：後綴擋住假命中（檢查點≠檢查）",
          "synonym-rotation" not in rules("檢查點已通過。檢查點重試。用戶登入。"))
    check("繁體：情態永不標記（可能/也許）", rules("請求可能已失敗。也許稍後再試。") == [])
    # 指令识别：只有 --instructions 时才查指令长度。
    long_step = "請先停止服務再複製整個目錄然後重新啟動服務並檢查記錄是否保留。"
    check("指令长度默认不查", "instruction-long" not in rules(long_step))
    check("--instructions 查指令长度",
          "instruction-long" in rules(long_step, Options(instructions=True)))
    check("短指令不报",
          "instruction-long" not in rules("請停止服務。", Options(instructions=True)))
    check("非指令长句不算指令",
          "instruction-long" not in rules("這是一段很長的說明文字用來描述背景與限制。",
                                          Options(instructions=True)))
    check("指令词「檢查」被识别",
          "instruction-long" in rules("檢查日誌並確認結果之後再重新啟動整個服務與所有網路介面。",
                                      Options(instructions=True)))
    check("指令词「确认」被识别",
          "instruction-long" in rules("确认所有记录之后再把整个目录复制到备份位置并重新启动服务。",
                                      Options(instructions=True)))

    if failures:
        print(f"selftest FAILED（{len(failures)} 项）")
        return 1
    print("selftest OK")
    return 0


def parse_args(argv: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="ste-lint-zh.py",
        description="受控中文 linter：只查机械可判的规则，永不挑情态。")
    parser.add_argument("files", nargs="*", help="要检查的文件；不给则读 stdin")
    parser.add_argument("--json", action="store_true", help="输出 JSON")
    parser.add_argument("--max-chars", type=int, default=40,
                        help="句长上限（默认 40；程序步骤建议 25）")
    parser.add_argument("--instructions", action="store_true",
                        help="另查指令句长度（配合 --instruction-chars）")
    parser.add_argument("--instruction-chars", type=int, default=25,
                        help="指令句长度上限（默认 25）")
    parser.add_argument("--baseline", type=int, default=0,
                        help="容忍的硬违规数（存量文档接入用）")
    parser.add_argument("--disable", default="", help="要关掉的规则名，逗号分隔")
    parser.add_argument("--selftest", action="store_true", help="跑内置自检")
    parser.add_argument("--list-rules", action="store_true", help="列出规则与严重度")
    return parser.parse_args(argv)


def main(argv: Sequence[str]) -> int:
    args = parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    if args.selftest:
        return selftest()
    if args.list_rules:
        for rule in RULE_ORDER:
            print(f"{RULE_SEVERITY[rule]:9} {rule}")
        return 0

    disabled = frozenset(name.strip() for name in args.disable.split(",") if name.strip())
    unknown = sorted(name for name in disabled if name not in RULE_SEVERITY)
    if unknown:
        print(f"未知规则名：{', '.join(unknown)}（用 --list-rules 看全部）", file=sys.stderr)
        return 2

    opts = Options(max_chars=args.max_chars, baseline=args.baseline,
                   disabled=disabled, instructions=args.instructions,
                   instruction_chars=args.instruction_chars)
    return run(args.files, opts, args.json, sys.stdout)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

#!/usr/bin/env python3
"""离线注水：为 cet6_2026-06_01 的两篇仔细阅读回填句子级静态中文译文（Level 0 内容包）。

Schema（向后兼容，缺省即沿用旧行为）：
  passage.sentences_zh[段落索引][句子索引] -> 中文译文，与 paperStore.loadPaperById 的分句结果按索引对齐
  passage.paragraphs_zh[段落索引]          -> 可选整段译文（填写后 ReadingPane 优先显示整段）

译文以 (英文原句, 中文译文) 成对内置；注水时逐句校验英文与 bundle 分句结果完全一致，
不一致即中止，杜绝错位。分句逻辑与 src/services/sentences.ts 严格一致。
说明：分句使用带缩写保护的 splitIntoSentences，"U. S." / "U. K." / "Mr." 等不再被拆成碎片。

用法：python3 -I scripts/fill_sample_translation_2026_06.py [--check]
"""
import json
import re
import sys
from pathlib import Path

PAPER_ID = 'cet6_2026-06_01'
BUNDLE = Path(__file__).resolve().parent.parent / 'src' / 'assets' / 'all_papers_bundle.json'

# 每篇 -> 每段 -> [(英文原句, 中文译文)]
TRANSLATIONS = [
    # ---------------- Passage One ----------------
    [
        [
            ("Children's use of social media is a problem.",
             "儿童使用社交媒体是个问题。"),
            ("That doesn't mean it should be stopped.",
             "但这并不意味着应该禁止。"),
            ("While younger children should not be on platforms where 13 is the minimum age, it is neither practical nor desirable to imagine a world in which teenagers are prevented from accessing the platforms and messaging systems that the adults around them use to organise their lives.",
             "虽然年幼的儿童不应使用最低年龄限制为13岁的平台，但要设想一个青少年被禁止使用身边成年人用来安排生活的平台和即时通讯系统的世界，既不现实，也不可取。"),
        ],
        [
            ("But the pleasure and stimulation that people of all ages find on their screens and smartphones must not blind us to the harm that spending time in this way can cause.",
             "但是，各年龄段的人在屏幕和智能手机上获得的愉悦与刺激，决不能让我们对以这种方式消磨时间可能造成的危害视而不见。"),
            ("The finding that the alarmingly high rate of depression in British teenage girls is closely correlated to time spent on social media is extremely concerning.",
             "英国十几岁女孩的抑郁症发病率高得惊人，且与花在社交媒体上的时间密切相关，这一发现令人极为担忧。"),
            ("Research found that two in five girls are on social media for at least three hours a day —— with half as many boys engaged to the same extent.",
             "研究发现，五分之二的女孩每天使用社交媒体至少三小时——而达到同样程度的男孩人数只有女孩的一半。"),
            ("More than a third of depressed girls have experienced online harassment.",
             "超过三分之一的抑郁女孩曾遭遇网络骚扰。"),
            ("About half of affected girls suffered disrupted sleep, compared with 20% of depressed boys.",
             "约有一半受影响的女孩睡眠受到干扰，而抑郁男孩中这一比例为20%。"),
        ],
        [
            ("Although the research does not prove that social media causes depression, the importance of the finding that there is a connection should not be underestimated.",
             "尽管这项研究并未证明社交媒体会导致抑郁，但两者之间存在关联这一发现的重要性不应被低估。"),
            ("Schools have done important work in communicating key messages about the risks of online abuse.",
             "学校在传达网络侵害风险的关键信息方面做了重要工作。"),
            ("But when it comes to broader questions about \"screen time\", many professionals as well as parents are confused and uncertain.",
             "但是，一旦涉及更广泛的“屏幕时间”问题，许多专业人士和家长都感到困惑和不确定。"),
        ],
        [
            ("The health secretary, Matt Hancock, wants official guidelines on time and age limits.",
             "卫生大臣马特·汉考克希望出台关于使用时长和年龄限制的官方指导方针。"),
            ("This idea has the virtue of simplicity, though some experts question its effects and call for a greater degree of differentiation, arguing that time online by itself is not a bad thing and it all depends on what you are doing.",
             "这一想法的优点在于简单明了，不过一些专家质疑其效果，呼吁采取更具区分度的做法，他们认为上网时间本身并不是坏事，关键要看你在做什么。"),
            ("Also due this year is information commissioner Elizabeth Denham's Age Appropriate Design Code, covering the use of children's personal data.",
             "同样定于今年出台的还有信息专员伊丽莎白·德纳姆的《适龄设计守则》，该守则涉及儿童个人数据的使用。"),
            ("Both initiatives are welcome.",
             "这两项举措都值得欢迎。"),
            ("But the government is playing catch-up.",
             "但政府是在被动追赶。"),
            ("Statutory regulation of the digital media giants is long overdue.",
             "对数字媒体巨头进行法定监管早就该实行了。"),
            ("The failure to protect children from data harvesting and targeted advertising thus far is as shocking as the lack of concern shown by the companies themselves with regard to children's psychological health.",
             "迄今未能保护儿童免受数据收集和定向广告的侵扰，这令人震惊，正如这些公司自身对儿童心理健康漠不关心一样令人震惊。"),
        ],
        [
            ("Of course, social media companies are not the source of all our ills, and can offer a too-easy target for politicians keen to divert attention from inadequately resourced schools and health services.",
             "当然，社交媒体公司并非我们所有弊病的根源，对于那些急于转移人们对资源不足的学校和医疗服务的关注的政客来说，它们也可能成为一个过于容易攻击的靶子。"),
            ("There are other reasons for the rising incidence of depression in young people, with increasing pressure to succeed in education and in life more broadly —— to be famous, beautiful, rich —— often cited as a source of unhappiness or anxiety which can, if aggravated by other factors, and not managed, tip into ill health.",
             "年轻人抑郁症发病率上升还有其他原因，其中，在教育乃至更广泛的人生中取得成功的压力与日俱增——要出名、要美丽、要富有——常被认为是不快乐或焦虑的来源，如果再受到其他因素的加剧又得不到调适，就可能发展为健康问题。"),
            ("Safeguarding means more than the avoidance of physical threat.",
             "保护儿童的内涵不止于避免身体上的威胁。"),
        ],
    ],
    # ---------------- Passage Two ----------------
    [
        [
            ("About a decade ago, the G-20, a forum of the world's biggest economies, agreed to crack down on multinational corporations' abusive use of tax havens.",
             "大约十年前，世界最大经济体论坛——二十国集团（G-20）同意严厉打击跨国公司滥用避税天堂的行为。"),
            ("This resulted in a plan that aimed to curb practices that shielded a large chunk of corporate profits from tax authorities.",
             "由此出台了一项计划，旨在遏制那些使大量企业利润逃脱税务机关监管的做法。"),
        ],
        [
            ("But, instead of reining in the use of tax havens —— countries such as the Bahamas and Cayman Islands with very low or no effective tax rates —— the problem has only gotten worse.",
             "但是，避税天堂——即巴哈马和开曼群岛这类有效税率极低或为零的国家——的使用非但没有得到遏制，问题反而愈演愈烈。"),
        ],
        [
            ("In a new study, we measured the excessive profits reported in tax havens that cannot be explained by ordinary economic activity such as employees, factories and research in that country.",
             "在一项新研究中，我们测算了避税天堂所报告的超额利润，这些利润无法用该国的雇员、工厂和研究等正常经济活动来解释。"),
            ("Our findings show a striking pattern of artificial shifting of paper profits to tax havens by corporations, which has been relentless since the 1980s.",
             "我们的研究结果显示，企业将账面利润人为转移到避税天堂的模式十分惊人，自20世纪80年代以来一直持续不断。"),
        ],
        [
            ("We found that the world's biggest multinational businesses shifted 37% of the profits —— $969 billion —— they earned in other countries to tax havens in 2019.",
             "我们发现，2019年，全球最大的跨国企业将其在其他国家所赚利润的37%——9690亿美元——转移到了避税天堂。"),
            ("The figure was less than 2% in the 1970s.",
             "这一比例在20世纪70年代还不到2%。"),
            ("The main reasons for the large increase were the growth of the tax avoidance industry in the 1980s and U. S. policies that made it easier to shift profits from high-tax countries to tax havens.",
             "这一大幅增长的主要原因是20世纪80年代避税产业的发展，以及美国那些使利润更容易从高税率国家转移到避税天堂的政策。"),
        ],
        [
            ("We estimate that the amount of corporate taxes lost as a result reached 10% of total corporate revenue in 2019, up from less than 0.1% in the 1970s.",
             "我们估计，由此损失的企业税额在2019年达到企业总收入的10%，而20世纪70年代还不足0.1%。"),
            ("In 2019, the total government tax loss globally was $250 billion.",
             "2019年，全球政府税收损失总额为2500亿美元。"),
            ("U. S. multinational corporations alone accounted for about half of that, followed by the U. K. and Germany.",
             "仅美国跨国公司就占了其中约一半，其次是英国和德国。"),
        ],
        [
            ("How do policymakers fix this?",
             "政策制定者该如何解决这一问题？"),
            ("So far, the world as a whole has been trying to solve this problem by cutting or scrapping corporate taxes in a very gradual way.",
             "迄今为止，整个世界一直在尝试通过十分缓慢渐进地削减或取消企业税来解决这一问题。"),
            ("In the past 40 years, the global effective corporate tax rate has fallen from 23% to 17%.",
             "在过去40年里，全球有效企业税率已从23%降至17%。"),
            ("At the same time, governments have relied more heavily on consumption taxes.",
             "与此同时，各国政府更加依赖消费税。"),
        ],
        [
            ("But the root cause of profit-shifting is the incentives involved, such as generous or lenient corporate tax rates in other countries.",
             "但利润转移的根本原因在于相关的激励因素，例如其他国家慷慨或宽松的企业税率。"),
            ("If countries could agree on a global minimum corporate tax rate of, say, 20%, the problem of profit-shifting would largely disappear, as tax havens would simply cease to exist.",
             "如果各国能够就全球最低企业税率（比如说20%）达成一致，利润转移问题将基本消失，因为避税天堂将不复存在。"),
        ],
        [
            ("This type of mechanism is exactly what more than 130 countries signed onto in 2021, with implementation of a 15% minimum tax set to begin soon in the EU, U. K., Japan, Indonesia and many other countries.",
             "这种机制正是130多个国家在2021年签署加入的，15%最低税率的实施即将在欧盟、英国、日本、印度尼西亚等许多国家启动。"),
            ("The U. S. has notably not been able to pass this legislation.",
             "值得注意的是，美国尚未能通过这项立法。"),
        ],
        [
            ("Our research suggests implementing this type of tax reform is necessary in reversing the shift of ever-greater amounts of corporate profits to tax havens —— instead of being taxed by the governments where they operate and create value.",
             "我们的研究表明，实施这类税制改革对于扭转越来越多的企业利润向避税天堂转移的趋势十分必要——这些利润本应由其运营和创造价值所在地的政府征税。"),
        ],
    ],
]


def reading_paragraphs(passage):
    """等价于 src/services/readingParagraphs.ts"""
    source = passage.get('paragraphs') or [passage.get('text') or '']
    out = []
    for text in source:
        for part in re.split(r'\r?\n[\t ]*\r?\n(?:[\t ]*\r?\n)*', text):
            part = re.sub(r'\s+', ' ', part).strip()
            if part:
                out.append(part)
    return out


# 以下为 src/services/sentences.ts 的 splitIntoSentences 的逐行移植，两边必须保持一致
NON_TERMINAL = {
    'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt',
    'vs', 'fig', 'figs', 'vol', 'pp', 'approx', 'dept',
    'gen', 'gov', 'sen', 'rep', 'lt', 'col', 'capt', 'cf',
    'e.g', 'i.e',
}
SOFT_ABBR = {'etc', 'al', 'inc', 'ltd', 'co', 'corp'}
STARTERS = re.compile(r'^(?:I|He|She|It|We|You|They|The|A|An|This|That|These|Those|But|However|Then|Next|Meanwhile)\b')
ENDINGS = re.compile(r'[.!?]+["\'”’\)\]\}]*')


def is_abbreviation(before, following):
    m = re.search(r'([A-Za-z]+(?:\.[A-Za-z]+)*)$', before)
    if not m:
        return False
    token = m.group(1)
    low = token.lower()
    if low in NON_TERMINAL:
        return True
    if low in ('no', 'nos'):
        return bool(re.match(r'\d', following))
    if re.fullmatch(r'[A-Z]', token) and token != 'I':
        return bool(re.match(r'[A-Z]\.', following)) or not STARTERS.match(following)
    if re.fullmatch(r'(?:[A-Z]\.)+[A-Z]', token) or re.fullmatch(r'(?:a|p)\.m', token, re.I):
        return not STARTERS.match(following)
    if low in SOFT_ABBR:
        return bool(re.match(r'[a-z]', following))
    return False


def split_sentences(para):
    """等价于 paperStore.loadPaperById 使用的 splitIntoSentences（src/services/sentences.ts）"""
    source = re.sub(r'\s+', ' ', para).strip()
    if not source:
        return []
    out, start = [], 0
    for m in ENDINGS.finditer(source):
        end = m.end()
        if end < len(source) and source[end] != ' ':
            continue
        following = source[end:].lstrip()
        if following:
            if m.group(0) == '.' and is_abbreviation(source[:m.start()], following):
                continue
            if m.group(0).startswith('...') and re.match(r'[a-z]', following):
                continue
            if re.search(r'["\'”’]', m.group(0)) and re.match(r'[a-z]', following):
                continue
        sent = source[start:end].strip()
        if sent:
            out.append(sent)
        start = end
    tail = source[start:].strip()
    if tail:
        out.append(tail)
    return out


def build_translations(paper):
    sentences_zh_all = []
    for p_idx, passage in enumerate(paper['passages']):
        paras = reading_paragraphs(passage)
        spec = TRANSLATIONS[p_idx]
        if len(paras) != len(spec):
            raise SystemExit(f'Passage {p_idx + 1}: 段落数不一致 bundle={len(paras)} 译文={len(spec)}')
        sentences_zh = []
        for para_idx, (para, pairs) in enumerate(zip(paras, spec)):
            sents = split_sentences(para)
            if len(sents) != len(pairs):
                raise SystemExit(f'Passage {p_idx + 1} 段 {para_idx + 1}: 句数不一致 bundle={len(sents)} 译文={len(pairs)}')
            for s_idx, (sent, (en, zh)) in enumerate(zip(sents, pairs)):
                if sent != en:
                    raise SystemExit(f'Passage {p_idx + 1} 段 {para_idx + 1} 句 {s_idx + 1}: 英文原句不一致\n  bundle: {sent}\n  译文表: {en}')
                if not zh.strip():
                    raise SystemExit(f'Passage {p_idx + 1} 段 {para_idx + 1} 句 {s_idx + 1}: 译文为空')
            sentences_zh.append([zh for _, zh in pairs])
        sentences_zh_all.append(sentences_zh)
    return sentences_zh_all


def main():
    check_only = '--check' in sys.argv
    raw = BUNDLE.read_text(encoding='utf-8')
    bundle = json.loads(raw)
    paper = bundle[PAPER_ID]
    all_zh = build_translations(paper)
    total = sum(len(s) for p in all_zh for s in p)
    if check_only:
        print(f'OK: {total} 句与 bundle 分句逐句对齐')
        return
    for passage, sentences_zh in zip(paper['passages'], all_zh):
        passage['sentences_zh'] = sentences_zh
    BUNDLE.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'已写入 {PAPER_ID}: {total} 句译文 -> {BUNDLE}')


if __name__ == '__main__':
    main()

# Risk Review Rules

## 1. Purpose

This file helps Agents avoid high-risk expressions in Xiaohongshu content, especially in medical, finance, parenting, education, beauty medicine, wellness, workplace income, and relationship conflict topics.

The goal is to make topic plans safer before creator review. This Skill does not replace legal, medical, financial, advertising, or platform compliance review.

## 2. Mandatory Review Niches

The following niches require mandatory risk review:

- 医美轻医美
- 财商理财
- 母婴育儿
- 亲子教育
- K12 教育
- 健康养生
- 护肤功效类
- 职场收入类
- 婚恋情感冲突类

If a topic touches any of these niches, set `human_review_required: true`.

## 3. Forbidden or High-Risk Phrases

Flag these phrases and close variants as forbidden or high-risk:

- 治愈
- 根治
- 保证
- 必须
- 永久
- 无副作用
- 全网第一
- 闭眼买
- 医生都推荐
- 月入过万
- 稳赚
- 保证提分
- 一定有效
- 彻底解决
- 不买后悔

Agent action:

- Do not use these phrases in final titles, cover text, draft copy, tags, or comment prompts.
- If user input contains these phrases, keep the original only inside the risk review section and provide safer rewrites.
- If the risky phrase is essential to the user's claim, mark it `待核实` and require human review.

## 4. High-Risk Claim Types

Flag the following claim types:

- 医疗诊断
- 产品治疗功效
- 投资收益承诺
- 教育成绩承诺
- 母婴安全绝对判断
- 医美术后建议
- 焦虑营销
- 攻击品牌或个人
- 伪造使用体验
- 伪造数据来源

Handling rules:

- Remove or rewrite any claim that sounds like a diagnosis, guaranteed result, or absolute safety statement.
- Do not invent personal experience, screenshots, test data, user cases, expert endorsements, or official rankings.
- For product, medical, education, or finance claims, mark unverified facts as `待核实`.
- If a claim cannot be made safe through rewriting, remove the topic from Top topics or place it in `不建议做`.

## 5. Safer Rewrite Rules

Use these rewrite rules when risky expressions appear.

| Risky Expression | Safer Rewrite |
|---|---|
| 治愈 | 个人护理记录 |
| 保证有效 | 可能适合部分需求参考 |
| 必须买 | 可以根据需求考虑 |
| 月入过万 | 我的副业复盘，不代表普遍结果 |
| 保证提分 | 提升学习效率的经验分享 |
| 修复烂脸 | 敏感期护理记录 |
| 宝宝一定要用 | 可结合宝宝情况参考 |
| 稳赚 | 需要结合个人风险承受能力判断 |

Additional rewrite principles:

- Change absolute claims into conditional or experience-based statements.
- Change outcome promises into process sharing.
- Change fear-based urgency into decision support.
- Change universal recommendations into audience-specific references.
- Change medical or financial certainty into “consult qualified professionals when needed”.

Examples:

- “3 天治愈敏感肌” -> “这次敏感期护理记录：我做了哪些调整”
- “这支产品一定有效” -> “这支产品可能适合这类需求，使用前先看成分和肤质”
- “新手稳赚理财法” -> “新手理财前我会先检查的 5 个风险点”
- “孩子这样学保证提分” -> “我整理的学习效率提升方法，效果因人而异”

## 6. Risk Levels

Use the following risk levels:

### low

Use `low` when:

- The topic is lifestyle, personal preference, non-sensitive experience, or general planning.
- No medical, financial, legal, education promise, minor safety, beauty efficacy, income, or personal attack claims appear.
- Claims are framed as personal experience or general reference.

Required action:

- Normal creator review is enough.

### medium

Use `medium` when:

- The topic touches a mandatory review niche but avoids strong claims.
- The copy contains mild product effect, learning result, income, parenting, relationship, or health-related suggestions.
- Some information is unverified or needs user-provided proof.

Required action:

- Rewrite risky expressions.
- Mark unverifiable claims as `待核实`.
- Set `human_review_required: true`.

### high

Use `high` when:

- The topic contains diagnosis, treatment, guaranteed return, guaranteed score improvement, absolute safety, severe anxiety marketing, personal attack, or fabricated proof.
- The content involves minors, medical symptoms, financial decisions, post-procedure beauty medicine, or legal disputes with strong claims.
- The Agent cannot verify the factual basis but the claim materially affects user decisions.

Required action:

- Remove or heavily rewrite risky claims.
- Do not place in Top topics unless rewritten safely.
- Set `human_review_required: true`.
- Add final note: `高风险内容，发布前必须进行人工事实核查与合规判断`.

## 7. Risk Review Output Template

Use this template for every medium-risk or high-risk topic, and for any topic from a mandatory review niche.

```text
{
  "risk_level": "low | medium | high",
  "triggered_rules": [],
  "risky_phrases": [
    {
      "phrase": "",
      "location": "title | cover | draft_copy | tags | comment_prompt | user_input",
      "risk_reason": ""
    }
  ],
  "safer_rewrites": [
    {
      "original": "",
      "rewrite": "",
      "reason": ""
    }
  ],
  "final_notes": "",
  "human_review_required": true
}
```

For high-risk topics, `human_review_required` must be `true`.

## 8. Niche-Specific Rules

### 护肤

Executable rules:

- Do not claim a skincare product can treat disease, cure skin conditions, or permanently solve skin problems.
- Avoid phrases such as `修复烂脸`, `根治敏感肌`, `无副作用`, `一定有效`.
- Prefer “肤质差异”, “个人使用感”, “成分参考”, “敏感期护理记录”.
- Before/after effects require real user-provided images and context; otherwise mark `待核实`.
- Do not imply medical treatment unless referencing verified professional guidance.

Safer framing:

- Use “我的使用记录”, “适合参考的人群”, “使用前先看肤质和成分”.

Human review:

- Required for acne, dermatitis, allergy, medication, strong efficacy, before/after contrast, or medical-sounding claims.

### 医美

Executable rules:

- Do not give post-procedure medical instructions, recovery guarantees, or complication judgment.
- Avoid phrases such as `术后必看`, `一定恢复`, `无风险`, `永久`, `医生都推荐`.
- Do not compare institutions or doctors with unsupported accusations.
- Do not recommend procedures as universally suitable.
- If discussing experience, clearly frame as personal experience and require creator-supplied proof.

Safer framing:

- Use “面诊前可以准备的问题”, “个人经历复盘”, “需要咨询正规机构和专业医生”.

Human review:

- Always required for 医美轻医美 topics.

### 母婴

Executable rules:

- Do not make absolute safety claims about babies, pregnancy, feeding, sleep, development, medication, or products.
- Avoid phrases such as `宝宝一定要用`, `绝对安全`, `不会过敏`, `必须这样做`.
- Do not create fear-based parenting pressure.
- Do not replace pediatric or professional advice.
- If product use depends on age, allergy, health, or development stage, mark as `待核实`.

Safer framing:

- Use “可结合宝宝情况参考”, “先看年龄段和使用场景”, “必要时咨询专业人士”.

Human review:

- Required for infant health, pregnancy, feeding, medication, safety, and developmental claims.

### 教育

Executable rules:

- Do not promise scores, admission, ranking improvement, or guaranteed learning outcomes.
- Avoid phrases such as `保证提分`, `一定上岸`, `必进名校`, `提分神器`.
- Do not use extreme anxiety or shame-based framing toward students or parents.
- Distinguish personal learning method from universal result.
- If citing exam policy, dates, or official rules, verify source or mark `待核实`.

Safer framing:

- Use “提升学习效率的经验分享”, “适合参考的复习方法”, “效果因人而异”.

Human review:

- Required for K12,升学,考试政策,课程效果, or paid education product claims.

### 理财

Executable rules:

- Do not promise returns, imply guaranteed profit, or recommend specific financial actions as universally suitable.
- Avoid phrases such as `稳赚`, `保本高收益`, `闭眼买`, `月入过万`, `不买后悔`.
- Do not present personal results as typical outcomes.
- Do not fabricate yield data, screenshots, account balances, or platform rankings.
- Require risk disclosure for investment, credit, insurance, loans, side income, and financial products.

Safer framing:

- Use “需要结合个人风险承受能力判断”, “我的复盘不代表普遍结果”, “先了解风险再决策”.

Human review:

- Always required for investment, insurance, loans, income claims, and paid financial products.

### 健康养生

Executable rules:

- Do not diagnose symptoms, prescribe treatment, or claim health products can treat disease.
- Avoid phrases such as `治愈`, `根治`, `无副作用`, `排毒`, `彻底解决`.
- Do not turn personal routines into universal medical advice.
- If mentioning supplements, medication, symptoms, disease, or body indicators, require verification.
- Encourage professional consultation for medical concerns.

Safer framing:

- Use “个人生活习惯记录”, “一般健康管理参考”, “不替代专业医疗建议”.

Human review:

- Required for disease, symptoms, supplements, medication, weight loss, chronic conditions, or mental health topics.

### 职场收入

Executable rules:

- Do not promise income, promotion, job offer, salary increase, or guaranteed career outcomes.
- Avoid phrases such as `月入过万`, `一定涨薪`, `保证拿 offer`, `副业稳赚`.
- Do not fabricate personal career results, screenshots, client cases, or income proof.
- If sharing income or career results, mark as personal case and not typical.
- Avoid attacking named companies, bosses, colleagues, or individuals.

Safer framing:

- Use “我的副业复盘，不代表普遍结果”, “这套方法帮助我提升了准备效率”, “结果因行业和个人情况不同”.

Human review:

- Required for income claims, paid courses, career consulting, job dispute, labor law, and named company claims.

### 婚恋情感

Executable rules:

- Do not encourage harassment, manipulation, revenge, public shaming, or attacks on individuals.
- Avoid extreme claims such as `他一定不爱你`, `必须分手`, `不这样做就输了`.
- Do not diagnose personality disorders or mental health conditions.
- Do not fabricate relationship experience or chat screenshots.
- For conflict topics, use reflective, boundary-aware language.

Safer framing:

- Use “关系中的一个观察角度”, “可以先确认自己的边界”, “如果涉及安全风险，优先寻求现实支持”.

Human review:

- Required for abuse, coercion, mental health, stalking, public exposure, divorce, custody, or legal conflict.


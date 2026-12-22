import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  ForbiddenWordCategory,
  ForbiddenWordCategoryMeta,
  ForbiddenWordRule,
  ForbiddenWordSettings,
} from '../../types';
import { api } from '../../api';

const FALLBACK_CATEGORIES: ForbiddenWordCategoryMeta[] = [
  { key: 'skincare_symptom', label: '护肤症状', description: '叠字/具象活人词替代' },
  { key: 'medical_action', label: '医疗药理', description: '表情/温和护理词替代' },
  { key: 'efficacy_claim', label: '强功效宣称', description: '备案友好大白话替代' },
  { key: 'extreme_ad_law', label: '极限词', description: '第一人称主观平替' },
  { key: 'traffic_diversion', label: '引流交易', description: '自然互动引导改写' },
];

const CATEGORY_BADGE_CLASS: Record<string, string> = {
  skincare_symptom: 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]',
  medical_action: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  efficacy_claim: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
  extreme_ad_law: 'bg-[#F3F5F8] text-[#334155] border-[#CBD5E1]',
  traffic_diversion: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
};

interface ForbiddenWordsManagerProps {
  initialRules?: ForbiddenWordRule[];
  canEdit?: boolean;
  onRulesChange?: (rules: ForbiddenWordRule[]) => void;
  onNotify?: (msg: string) => void;
}

export const ForbiddenWordsManager: React.FC<ForbiddenWordsManagerProps> = ({
  initialRules,
  canEdit = true,
  onRulesChange,
  onNotify,
}) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [categories, setCategories] = useState<ForbiddenWordCategoryMeta[]>(FALLBACK_CATEGORIES);
  const [rules, setRules] = useState<ForbiddenWordRule[]>(initialRules || []);
  const [settings, setSettings] = useState<ForbiddenWordSettings>({
    customRules: [],
    overrides: {},
    disabledIds: [],
  });
  const [activeCategory, setActiveCategory] = useState<'all' | ForbiddenWordCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [newWord, setNewWord] = useState('');
  const [newReplacement, setNewReplacement] = useState('');
  const [newCategory, setNewCategory] = useState<ForbiddenWordCategory>('skincare_symptom');

  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editingReplacement, setEditingReplacement] = useState('');
  const [editingCategory, setEditingCategory] = useState<ForbiddenWordCategory>('skincare_symptom');

  const applyServerState = (res: {
    categories?: ForbiddenWordCategoryMeta[];
    rules: ForbiddenWordRule[];
    settings: ForbiddenWordSettings;
  }) => {
    if (Array.isArray(res.categories) && res.categories.length > 0) {
      setCategories(res.categories);
    }
    setRules(res.rules || []);
    if (res.settings) setSettings(res.settings);
    onRulesChange?.(res.rules || []);
  };

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .getForbiddenWordRules()
      .then((res) => {
        if (!alive) return;
        applyServerState(res);
      })
      .catch((err: any) => {
        if (!alive) return;
        onNotify?.(err?.message || '读取违禁词替换词表失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const categoryLabelMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of categories) map[c.key] = c.label;
    return map;
  }, [categories]);

  const counts = useMemo(() => {
    const total = rules.length;
    const enabled = rules.filter((r) => r.enabled).length;
    const custom = rules.filter((r) => r.isCustom).length;
    return { total, enabled, custom };
  }, [rules]);

  const filteredRules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rules.filter((r) => {
      if (activeCategory !== 'all' && r.category !== activeCategory) return false;
      if (!q) return true;
      return (
        r.word.toLowerCase().includes(q) ||
        r.replacement.toLowerCase().includes(q) ||
        String(categoryLabelMap[r.category] || '').toLowerCase().includes(q)
      );
    });
  }, [rules, activeCategory, searchQuery, categoryLabelMap]);

  const persistSettings = async (next: ForbiddenWordSettings, successMsg: string) => {
    setSaving(true);
    try {
      const res = await api.saveForbiddenWordRules(next);
      applyServerState(res);
      onNotify?.(successMsg);
    } catch (err: any) {
      onNotify?.(err?.message || '保存违禁词词表失败');
    } finally {
      setSaving(false);
    }
  };

  const handleAddRule = async () => {
    const word = newWord.trim();
    const replacement = newReplacement.trim();
    if (!word) {
      onNotify?.('请先输入需要替换的原词');
      return;
    }
    const existing = rules.find((r) => r.word.toLowerCase() === word.toLowerCase());
    if (existing) {
      onNotify?.(`词条「${word}」已存在，可直接在列表中编辑其替换词`);
      return;
    }
    const newItem: ForbiddenWordRule = {
      id: `fw_c_${Date.now().toString(36)}`,
      category: newCategory,
      word,
      replacement,
      enabled: true,
      isCustom: true,
    };
    const next: ForbiddenWordSettings = {
      ...settings,
      customRules: [newItem, ...(settings.customRules || [])],
    };
    await persistSettings(next, `已新增替换词：「${word}」→「${replacement || '删除'}」`);
    setNewWord('');
    setNewReplacement('');
  };

  const handleToggleRule = async (rule: ForbiddenWordRule) => {
    if (!canEdit) return;
    if (rule.isCustom) {
      const nextCustom = (settings.customRules || []).map((c) =>
        c.id === rule.id ? { ...c, enabled: !rule.enabled } : c
      );
      await persistSettings(
        { ...settings, customRules: nextCustom },
        `已${rule.enabled ? '停用' : '启用'}自定义词条「${rule.word}」`
      );
    } else {
      const disabledSet = new Set(settings.disabledIds || []);
      if (rule.enabled) disabledSet.add(rule.id);
      else disabledSet.delete(rule.id);
      await persistSettings(
        { ...settings, disabledIds: [...disabledSet] },
        `已${rule.enabled ? '停用' : '启用'}内置词条「${rule.word}」`
      );
    }
  };

  const handleSaveEdit = async (rule: ForbiddenWordRule) => {
    const cleanRep = editingReplacement.trim();
    if (rule.isCustom) {
      const nextCustom = (settings.customRules || []).map((c) =>
        c.id === rule.id ? { ...c, replacement: cleanRep, category: editingCategory } : c
      );
      await persistSettings(
        { ...settings, customRules: nextCustom },
        `已更新「${rule.word}」→「${cleanRep || '删除'}」`
      );
    } else {
      const nextOverrides = {
        ...(settings.overrides || {}),
        [rule.id]: {
          ...(settings.overrides?.[rule.id] || {}),
          replacement: cleanRep,
          category: editingCategory,
        },
      };
      await persistSettings(
        { ...settings, overrides: nextOverrides },
        `已覆写内置词条「${rule.word}」→「${cleanRep || '删除'}」`
      );
    }
    setEditingRuleId(null);
  };

  const handleRestoreBuiltin = async (rule: ForbiddenWordRule) => {
    const nextOverrides = { ...(settings.overrides || {}) };
    delete nextOverrides[rule.id];
    await persistSettings(
      { ...settings, overrides: nextOverrides },
      `已恢复「${rule.word}」的默认替换词`
    );
  };

  const handleDeleteCustom = async (rule: ForbiddenWordRule) => {
    if (!window.confirm(`确认删除自定义替换词条「${rule.word}」？`)) return;
    const nextCustom = (settings.customRules || []).filter((c) => c.id !== rule.id);
    await persistSettings({ ...settings, customRules: nextCustom }, `已删除词条「${rule.word}」`);
  };

  const handleResetAll = async () => {
    if (!window.confirm('确认恢复为默认违禁词替换词表？这会清空自定义词条、覆写与停用设置。')) {
      return;
    }
    setSaving(true);
    try {
      const res = await api.resetForbiddenWordRules();
      applyServerState(res);
      onNotify?.('已恢复默认违禁词替换词表');
    } catch (err: any) {
      onNotify?.(err?.message || '恢复默认词表失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Header stats & reset */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#E2E8F0] bg-[#F3F5F8] px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#0F172A]">
          <ShieldCheck className="w-4 h-4 text-[#059669] shrink-0" />
          <span className="font-semibold">违禁词分级替换词表</span>
          <span className="font-num text-[11px] px-2 py-0.5 rounded bg-white border border-[#E2E8F0] text-[#475569]">
            共 {counts.total} 条 · 启用 {counts.enabled} 条 · 自定义 {counts.custom} 条
          </span>
        </div>
        {canEdit && (
          <button
            type="button"
            disabled={saving}
            onClick={handleResetAll}
            className="ts-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            恢复默认词表
          </button>
        )}
      </div>

      <div className="rounded-[6px] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 text-[11.5px] text-[#065F46] leading-relaxed">
        自动替换与「一键安全替换」会严格豁免 <strong>#话题标签</strong> 以及商单必带词、品牌名、产品名；复合词按最长优先匹配（如「猛药→高浓度猛料」优先于「药→💊」）。
      </div>

      {/* Add custom rule */}
      {canEdit && (
        <div className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 space-y-2">
          <div className="text-[11.5px] font-semibold text-[#0F172A]">新增自定义替换词条</div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              value={newWord}
              onChange={(e) => setNewWord(e.target.value)}
              placeholder="原词（如：闭口）"
              className="ts-input sm:col-span-3 px-2.5 py-1.5 text-[12px]"
            />
            <input
              value={newReplacement}
              onChange={(e) => setNewReplacement(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddRule();
                }
              }}
              placeholder="替换词（留空则删除原词）"
              className="ts-input sm:col-span-4 px-2.5 py-1.5 text-[12px]"
            />
            <select
              aria-label="选择词条分类"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as ForbiddenWordCategory)}
              className="ts-input sm:col-span-3 px-2 py-1.5 text-[12px] bg-white"
            >
              {categories.map((cat) => (
                <option key={cat.key} value={cat.key}>
                  {cat.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={saving || !newWord.trim()}
              onClick={handleAddRule}
              className="ts-btn-primary sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[12px] cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              添加
            </button>
          </div>
        </div>
      )}

      {/* Filter & search */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveCategory('all')}
            className={`px-2.5 py-1 rounded-[5px] text-[11.5px] font-medium cursor-pointer border ${
              activeCategory === 'all'
                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                : 'bg-white text-[#475569] border-[#E2E8F0] hover:text-[#0F172A]'
            }`}
          >
            全部 ({rules.length})
          </button>
          {categories.map((cat) => {
            const catCount = rules.filter((r) => r.category === cat.key).length;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setActiveCategory(cat.key)}
                title={cat.description}
                className={`px-2.5 py-1 rounded-[5px] text-[11.5px] font-medium cursor-pointer border ${
                  activeCategory === cat.key
                    ? 'bg-[#E11D48] text-white border-[#E11D48]'
                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:text-[#0F172A]'
                }`}
              >
                {cat.label} ({catCount})
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-48">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索原词或替换词"
            className="ts-input w-full pl-8 pr-2.5 py-1 text-[12px]"
          />
        </div>
      </div>

      {/* Rules list */}
      <div className="rounded-[8px] border border-[#E2E8F0] bg-white overflow-hidden">
        {loading ? (
          <div className="p-6 text-center text-[12px] text-[#64748B]">正在加载违禁词词表…</div>
        ) : filteredRules.length === 0 ? (
          <div className="p-6 text-center text-[12px] text-[#64748B]">未找到匹配的词条</div>
        ) : (
          <div className="max-h-[340px] overflow-y-auto thin-scroll divide-y divide-[#E2E8F0]">
            {filteredRules.map((rule) => {
              const isEditing = editingRuleId === rule.id;
              const isOverridden = !rule.isCustom && Boolean(settings.overrides?.[rule.id]);
              return (
                <div
                  key={rule.id}
                  className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] ${
                    rule.enabled ? 'bg-white' : 'bg-[#F8FAFC] opacity-65'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                    <span
                      className={`text-[10.5px] px-1.5 py-0.5 rounded border shrink-0 ${
                        CATEGORY_BADGE_CLASS[rule.category] || 'bg-[#F3F5F8] text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      {categoryLabelMap[rule.category] || rule.category}
                    </span>
                    <span className="font-semibold text-[#0F172A] break-all">{rule.word}</span>
                    <span className="text-[#94A3B8]">→</span>
                    {isEditing ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          value={editingReplacement}
                          onChange={(e) => setEditingReplacement(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveEdit(rule);
                            } else if (e.key === 'Escape') {
                              setEditingRuleId(null);
                            }
                          }}
                          className="ts-input px-2 py-0.5 text-[12px] w-40"
                          placeholder="留空则删除"
                          autoFocus
                        />
                        <select
                          value={editingCategory}
                          onChange={(e) => setEditingCategory(e.target.value as ForbiddenWordCategory)}
                          className="ts-input px-1.5 py-0.5 text-[11.5px] bg-white"
                        >
                          {categories.map((c) => (
                            <option key={c.key} value={c.key}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSaveEdit(rule)}
                          className="p-1 rounded bg-[#0F172A] text-white cursor-pointer"
                          title="保存"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingRuleId(null)}
                          className="p-1 rounded bg-[#F3F5F8] text-[#475569] cursor-pointer"
                          title="取消"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <span className="text-[#059669] font-medium break-all">
                        {rule.replacement || '（直接删除）'}
                      </span>
                    )}
                    {rule.isCustom && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EFF6FF] text-[#1D4ED8] font-medium">
                        自定义
                      </span>
                    )}
                    {isOverridden && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] font-medium">
                        已覆写
                      </span>
                    )}
                  </div>

                  {canEdit && !isEditing && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setEditingRuleId(rule.id);
                          setEditingReplacement(rule.replacement);
                          setEditingCategory(rule.category);
                        }}
                        className="p-1 rounded hover:bg-[#F3F5F8] text-[#475569] hover:text-[#0F172A] cursor-pointer"
                        title="编辑替换词"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {isOverridden && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleRestoreBuiltin(rule)}
                          className="px-1.5 py-0.5 rounded border border-[#E2E8F0] text-[10.5px] text-[#475569] hover:text-[#0F172A] cursor-pointer"
                          title="恢复内置默认"
                        >
                          还原
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleToggleRule(rule)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer border ${
                          rule.enabled
                            ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                            : 'bg-[#F3F5F8] text-[#64748B] border-[#CBD5E1]'
                        }`}
                      >
                        {rule.enabled ? '启用中' : '已停用'}
                      </button>
                      {rule.isCustom && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDeleteCustom(rule)}
                          className="p-1 rounded hover:bg-[#FFF1F2] text-[#94A3B8] hover:text-[#BE123C] cursor-pointer"
                          title="删除自定义词条"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

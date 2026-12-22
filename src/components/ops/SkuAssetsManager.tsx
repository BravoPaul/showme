import React, { useEffect, useMemo, useState } from 'react';
import { ImagePlus, Package, Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { Organization, SkuAsset } from '../../types';
import { api } from '../../api';
import { fileToBase64 } from './utils';

interface SkuAssetsManagerProps {
  organizations: Organization[];
  skuAssets: SkuAsset[];
  onSkuAssetsChange: (items: SkuAsset[]) => void;
  onNotify: (msg: string) => void;
  onClose?: () => void;
}

export const SkuAssetsManager: React.FC<SkuAssetsManagerProps> = ({
  organizations,
  skuAssets,
  onSkuAssetsChange,
  onNotify,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [orgId, setOrgId] = useState(organizations[0]?.id || 'org-individual');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [brandName, setBrandName] = useState('');

  useEffect(() => {
    if (organizations.length > 0 && !organizations.some((o) => o.id === orgId)) {
      setOrgId(organizations[0].id);
    }
  }, [organizations, orgId]);
  const [productName, setProductName] = useState('');
  const [aliasesText, setAliasesText] = useState('');
  const [filingCode, setFilingCode] = useState('');
  const [rawCopy, setRawCopy] = useState('');
  const [quantText, setQuantText] = useState('');
  const [tipsText, setTipsText] = useState('');
  const [sellingText, setSellingText] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return skuAssets;
    return skuAssets.filter((a) =>
      `${a.brandName} ${a.productName} ${(a.aliases || []).join(' ')} ${a.filingCode}`
        .toLowerCase()
        .includes(q)
    );
  }, [skuAssets, search]);

  const splitList = (raw: string) => [
    ...new Set(
      raw
        .split(/[,，、\n；;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];

  const splitTipsList = (raw: string) => [
    ...new Set(
      raw
        .split(/[\n；;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];

  const resetForm = () => {
    setEditingId(null);
    setBrandName('');
    setProductName('');
    setAliasesText('');
    setFilingCode('');
    setRawCopy('');
    setQuantText('');
    setTipsText('');
    setSellingText('');
    setImageUrls([]);
  };

  const handleStartEdit = (item: SkuAsset) => {
    setEditingId(item.id);
    setOrgId(item.orgId || organizations[0]?.id || 'org-individual');
    setBrandName(item.brandName || '');
    setProductName(item.productName || '');
    setAliasesText((item.aliases || []).join('、'));
    setFilingCode(item.filingCode || '');
    setQuantText((item.quantitativeParams || []).join('、'));
    setTipsText((item.counterIntuitiveTips || []).join('\n'));
    setSellingText((item.sellingPoints || []).join('、'));
    setImageUrls(Array.isArray(item.imageUrls) ? [...item.imageUrls] : []);
  };

  const handleExtractFacts = async () => {
    if (!rawCopy.trim()) {
      onNotify('请先粘贴产品介绍、成分或使用说明原文');
      return;
    }
    setParsing(true);
    try {
      const res = await api.parseSkuFacts(rawCopy.trim());
      if (res.quantitativeParams.length > 0) setQuantText(res.quantitativeParams.join('、'));
      if (res.counterIntuitiveTips.length > 0) setTipsText(res.counterIntuitiveTips.join('\n'));
      if (res.sellingPoints.length > 0) setSellingText(res.sellingPoints.join('、'));
      if (res.filingCode) setFilingCode(res.filingCode);
      onNotify(`已提取 ${res.quantitativeParams.length} 项定量参数、${res.counterIntuitiveTips.length} 条反直觉手法`);
    } catch (err: any) {
      onNotify(err?.message || '提取事实失败');
    } finally {
      setParsing(false);
    }
  };

  const handleUploadImg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploading(true);
    try {
      const next: string[] = [];
      for (const f of files.slice(0, 4)) {
        const b64 = await fileToBase64(f);
        const res = await api.adminUploadImage({ base64Data: b64, filename: f.name });
        if (res.url) next.push(res.url);
      }
      setImageUrls((prev) => [...prev, ...next].slice(0, 6));
      onNotify(`已上传 ${next.length} 张官方产品图`);
    } catch (err: any) {
      onNotify(err?.message || '上传官图失败');
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async () => {
    if (!productName.trim()) {
      onNotify('请先填写产品名称');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        orgId,
        brandName: brandName.trim(),
        productName: productName.trim(),
        aliases: splitList(aliasesText),
        filingCode: filingCode.trim(),
        quantitativeParams: splitList(quantText),
        counterIntuitiveTips: splitTipsList(tipsText),
        sellingPoints: splitList(sellingText),
        imageUrls,
      };
      if (editingId) {
        const res = await api.updateSkuAsset(editingId, payload);
        onSkuAssetsChange(res.skuAssets);
        resetForm();
        onNotify(`已更新 SKU「${res.skuAsset.productName}」`);
      } else {
        const res = await api.createSkuAsset(payload);
        onSkuAssetsChange(res.skuAssets);
        resetForm();
        onNotify(`已入库「${res.skuAsset.productName}」，后续选题命中产品名将自动注入 FactPack`);
      }
    } catch (err: any) {
      onNotify(err?.message || '保存 SKU 资产失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: SkuAsset) => {
    if (!window.confirm(`确认删除 SKU「${item.productName}」？`)) return;
    try {
      const res = await api.deleteSkuAsset(item.id);
      onSkuAssetsChange(res.skuAssets);
      onNotify(`已删除 SKU「${item.productName}」`);
    } catch (err: any) {
      onNotify(err?.message || '删除失败');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Package className="w-4 h-4 text-[#E11D48]" />
          <div>
            <h3 className="text-[14px] font-bold text-[#0F172A]">机构共享 SKU 官图与事实库</h3>
            <p className="text-[11.5px] text-[#64748B]">
              常用单品录入 1 次官图、浓度时长与反直觉手法，全矩阵选题自动命中复用（免重复传图、免爬虫）
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="ts-btn-secondary px-2.5 py-1 text-[12px] inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            关闭
          </button>
        )}
      </div>

      {/* Add form */}
      <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            placeholder="品牌名（如：丝塔芙）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
          <input
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
            placeholder="产品名（必填）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
          <input
            value={aliasesText}
            onChange={(e) => setAliasesText(e.target.value)}
            placeholder="常用别称（逗号分隔）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
          <select
            value={orgId}
            onChange={(e) => setOrgId(e.target.value)}
            className="ts-input px-2 py-1.5 text-[12px] bg-white"
          >
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orgName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <textarea
            rows={2}
            value={rawCopy}
            onChange={(e) => setRawCopy(e.target.value)}
            placeholder="粘贴产品说明/成分/使用禁忌原文，点右侧一键无损提取定量参数与反直觉手法"
            className="ts-input flex-1 min-w-[220px] px-2.5 py-1.5 text-[12px] bg-white"
          />
          <button
            type="button"
            disabled={parsing}
            onClick={() => void handleExtractFacts()}
            className="ts-btn-secondary px-3 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#E11D48]" />
            {parsing ? '提取中…' : '一键提取事实'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            value={quantText}
            onChange={(e) => setQuantText(e.target.value)}
            placeholder="定量参数（顿号分隔，如：30% VCIP、20s、96h保湿）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
          <input
            value={filingCode}
            onChange={(e) => setFilingCode(e.target.value)}
            placeholder="备案/特证号（选填，如：川G妆网备字...）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
          <input
            value={tipsText}
            onChange={(e) => setTipsText(e.target.value)}
            placeholder="反直觉手法/禁忌（如：敏感期勿热敷、隔晚点涂）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
          <input
            value={sellingText}
            onChange={(e) => setSellingText(e.target.value)}
            placeholder="核心卖点（顿号分隔）"
            className="ts-input px-2.5 py-1.5 text-[12px] bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="ts-btn-secondary px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 cursor-pointer">
              <ImagePlus className="w-3.5 h-3.5" />
              {uploading ? '上传中…' : '上传官方白底图'}
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleUploadImg}
                className="hidden"
              />
            </label>
            {imageUrls.map((u, i) => (
              <div key={u} className="relative w-10 h-10 rounded border border-[#E2E8F0] overflow-hidden bg-white">
                <img src={u} alt={`官图${i + 1}`} className="w-full h-full object-contain" />
                <button
                  type="button"
                  onClick={() => setImageUrls((p) => p.filter((_, idx) => idx !== i))}
                  className="absolute -top-0.5 -right-0.5 bg-[#0F172A] text-white rounded-full w-4 h-4 text-[10px] leading-none cursor-pointer"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="ts-btn-secondary px-2.5 py-1.5 text-[12px] cursor-pointer"
              >
                取消编辑
              </button>
            )}
            <button
              type="button"
              disabled={saving || !productName.trim()}
              onClick={() => void handleCreate()}
              className="ts-btn-accent px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? '保存中…' : editingId ? '保存修改' : '入库 SKU 资产'}
            </button>
          </div>
        </div>
      </div>

      {/* List */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-[#0F172A]">
          已入库资产（{filtered.length}）
        </span>
        <div className="relative w-52">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索品牌/产品/备案号"
            className="ts-input w-full pl-8 pr-2.5 py-1 text-[12px]"
          />
        </div>
      </div>

      <div className="max-h-[280px] overflow-y-auto thin-scroll space-y-2">
        {filtered.length === 0 ? (
          <div className="rounded-[8px] border border-dashed border-[#CBD5E1] p-5 text-center text-[12px] text-[#64748B]">
            暂无匹配 SKU 资产，录入后生成卡片会自动嵌入官图并锁定定量参数
          </div>
        ) : (
          filtered.map((item) => (
            <div
              key={item.id}
              className="rounded-[8px] border border-[#E2E8F0] bg-white p-3 flex flex-wrap items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {item.imageUrls?.[0] ? (
                  <img
                    src={item.imageUrls[0]}
                    alt={item.productName}
                    className="w-12 h-12 rounded border border-[#E2E8F0] object-contain bg-[#F8FAFC] shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded border border-dashed border-[#CBD5E1] bg-[#F8FAFC] flex items-center justify-center text-[10px] text-[#94A3B8] shrink-0">
                    无图
                  </div>
                )}
                <div className="min-w-0 space-y-1 text-[11.5px]">
                  <div className="font-bold text-[#0F172A]">
                    {item.brandName ? `${item.brandName} · ` : ''}
                    {item.productName}
                    {item.filingCode && (
                      <span className="ml-2 font-num text-[10.5px] font-normal px-1.5 py-0.5 rounded bg-[#F3F5F8] text-[#475569]">
                        {item.filingCode}
                      </span>
                    )}
                  </div>
                  {item.quantitativeParams?.length > 0 && (
                    <div className="text-[#334155]">
                      参数：{item.quantitativeParams.join(' / ')}
                    </div>
                  )}
                  {item.counterIntuitiveTips?.length > 0 && (
                    <div className="text-[#B45309]">
                      禁忌/手法：{item.counterIntuitiveTips.join('；')}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleStartEdit(item)}
                  className="p-1.5 rounded hover:bg-[#F1F5F9] text-[#94A3B8] hover:text-[#0F172A] cursor-pointer"
                  title="编辑 SKU"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(item)}
                  className="p-1.5 rounded hover:bg-[#FFF1F2] text-[#94A3B8] hover:text-[#BE123C] cursor-pointer"
                  title="删除 SKU"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

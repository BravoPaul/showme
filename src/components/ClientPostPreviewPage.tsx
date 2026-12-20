import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Film, ShieldAlert } from 'lucide-react';
import { PublicPostPreviewData } from '../types';
import { api } from '../api';
import { XhsOneToOnePreview } from './XhsOneToOnePreview';

interface ClientPostPreviewPageProps {
  shareToken: string;
}

export const ClientPostPreviewPage: React.FC<ClientPostPreviewPageProps> = ({ shareToken }) => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<PublicPostPreviewData | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorStatus, setErrorStatus] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErrorMsg('');
    api
      .getPublicPostPreview(shareToken)
      .then((res) => {
        if (!cancelled) {
          setData(res);
          document.title = `${res.brandName ? `${res.brandName} · ` : ''}小红书成稿预览`;
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setErrorMsg(err?.message || '预览链接无效或已失效');
          setErrorStatus(Number(err?.status || 0));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shareToken]);

  return (
    <div
      data-theme="warm"
      className="min-h-screen w-full bg-[#FCF8F2] text-[#2B211B] flex flex-col"
    >
      <header className="w-full bg-white border-b border-[#ECE2D6] px-4 sm:px-8 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-full bg-[#C44125] text-white flex items-center justify-center text-[14px] font-bold">
            S
          </span>
          <div>
            <div className="text-[14px] font-bold text-[#2B211B]">ShowMe · 品牌审稿只读预览</div>
            <div className="text-[11.5px] text-[#7A6A60]">
              免登录查看最终发布效果（如需修改请在微信群告知对应运营）
            </div>
          </div>
        </div>
        {data && (
          <span
            className={`px-3 py-1 rounded-full text-[12px] font-semibold inline-flex items-center gap-1 ${
              data.reviewStatus === 'approved'
                ? 'bg-[#E6F3ED] text-[#287454]'
                : data.reviewStatus === 'revision_requested'
                  ? 'bg-[#FFF0E6] text-[#9E3B22]'
                  : 'bg-[#FDF2E4] text-[#C7781A]'
            }`}
          >
            {data.reviewStatus === 'approved' ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                已确认过稿
              </>
            ) : data.reviewStatus === 'revision_requested' ? (
              '修改中'
            ) : (
              <>
                <Clock className="w-3.5 h-3.5" />
                待品牌确认
              </>
            )}
          </span>
        )}
      </header>

      <main className="flex-1 w-full max-w-[1040px] mx-auto px-4 sm:px-6 py-8">
        {loading ? (
          <div className="bg-white rounded-[20px] p-12 text-center text-[14px] text-[#7A6A60] shadow-[0_2px_14px_rgba(43,33,27,0.045)]">
            正在加载成稿预览...
          </div>
        ) : errorMsg || !data ? (
          <div className="bg-white rounded-[20px] p-10 max-w-md mx-auto text-center space-y-3 shadow-[0_2px_14px_rgba(43,33,27,0.045)]">
            <ShieldAlert className="w-10 h-10 text-[#C44125] mx-auto" />
            <h1 className="text-[18px] font-bold text-[#2B211B]">
              {errorStatus === 410 ? '审稿链接已过期' : '预览链接已失效'}
            </h1>
            <p className="text-[13.5px] text-[#7A6A60] leading-relaxed">
              {errorMsg || '请联系负责此商单的运营重新签发最新预览链接。'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-4">
              <div className="bg-white rounded-[20px] p-6 space-y-4 shadow-[0_2px_14px_rgba(43,33,27,0.045)]">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FFF0E6] text-[#9E3B22] text-[11.5px] font-semibold">
                    {data.contentFormat === 'video_script' ? (
                      <>
                        <Film className="w-3.5 h-3.5" />
                        口播视频脚本
                      </>
                    ) : (
                      '小红书图文成稿'
                    )}
                  </div>
                  <h1 className="text-[20px] font-bold text-[#2B211B] leading-snug pt-1">
                    {data.title || '待定稿标题'}
                  </h1>
                </div>

                {(data.brandName || data.productName || data.publishDeadline) && (
                  <div className="rounded-[14px] bg-[#F7EFE5] p-3.5 space-y-1.5 text-[13px]">
                    {data.brandName && (
                      <div className="text-[#2B211B]">
                        <span className="text-[#7A6A60]">合作品牌：</span>
                        <span className="font-semibold">{data.brandName}</span>
                      </div>
                    )}
                    {data.productName && (
                      <div className="text-[#2B211B]">
                        <span className="text-[#7A6A60]">推广产品：</span>
                        <span className="font-semibold">{data.productName}</span>
                      </div>
                    )}
                    {data.publishDeadline && (
                      <div className="text-[#2B211B] inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-[#C44125]" />
                        <span className="text-[#7A6A60]">计划发布日：</span>
                        <span className="font-num font-semibold">{data.publishDeadline}</span>
                      </div>
                    )}
                  </div>
                )}

                <p className="text-[13px] text-[#7A6A60] leading-relaxed">
                  右侧为 1:1 手机端真实效果预览（可在手机屏内上下滑动阅读全文
                  {data.contentFormat === 'video_script' ? '，并切换查看口播分镜提词器' : ''}
                  ）。确认无误后直接在微信回复「过稿」，运营将立即通知博主按计划发布。
                </p>
              </div>
            </div>

            <div className="lg:col-span-7 flex justify-center">
              <XhsOneToOnePreview
                theme="warm"
                authorName={data.authorDisplayName}
                authorHandle={data.authorDisplayName}
                avatarText={data.authorAvatarText}
                title={data.title}
                body={data.body}
                tags={data.tags || []}
                imageUrls={
                  data.imageUrls && data.imageUrls.length > 0
                    ? data.imageUrls
                    : data.coverUrl
                      ? [data.coverUrl]
                      : []
                }
                contentFormat={data.contentFormat}
                videoScript={data.videoScript || null}
                statusBadge={data.reviewStatus === 'approved' ? '已确认过稿' : '客户预览'}
              />
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

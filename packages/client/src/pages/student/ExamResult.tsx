import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Card, Tag, Spin, Empty, message, Result, Button, Typography, Space, Statistic, Segmented,
} from 'antd';
import {
  TrophyOutlined, CheckCircleOutlined, CloseCircleOutlined, ExclamationCircleOutlined,
  ArrowLeftOutlined, ReloadOutlined, CommentOutlined,
} from '@ant-design/icons';
import api from '../../services/api';
import type { StudentSubmission, SubmissionDetail } from '../../types';

const { Title, Text } = Typography;

/**
 * 历史脏数据防御：旧版自动判分曾把「自动判分完成…」写进 graderComment，
 * 这类机器文案不是教师评语，学生端不展示（新版服务端已停写，见 grading-service）
 */
function isSystemComment(comment: string | null | undefined): boolean {
  return !!comment && comment.startsWith('自动判分');
}

/** 题目判定状态：待复核（未定分）/ 通过 / 未通过 */
function detailStatus(detail: SubmissionDetail): 'correct' | 'wrong' | 'review' {
  if (detail.isCorrect === null || detail.isCorrect === undefined) return 'review';
  return detail.isCorrect ? 'correct' : 'wrong';
}

// 数字统一等宽（tabular-nums），得分不跳动
const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

export function ExamResultPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [submission, setSubmission] = useState<StudentSubmission | null>(null);
  const [loading, setLoading] = useState(true);
  // 加载失败不再是死路：给「重试」与「返回我的考试」出口
  const [loadError, setLoadError] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  // 逐题得分的筛选
  const [detailFilter, setDetailFilter] = useState<'all' | 'correct' | 'wrong' | 'review'>('all');

  useEffect(() => {
    setLoading(true);
    setLoadError(false);
    api
      .get(`/my-exams/${id}/result`)
      .then((res) => setSubmission(res.data))
      .catch(() => {
        setLoadError(true);
        message.error('成绩加载失败，请重试');
      })
      .finally(() => setLoading(false));
  }, [id, reloadTick]);

  if (loading) return <div style={{ textAlign: 'center', padding: 100 }}><Spin size="large" /></div>;

  // 加载失败：错误态 + 重试 + 返回我的考试（此前是只有一行「未找到成绩」的死路）
  if (loadError) {
    return (
      <div className="page-container" style={{ maxWidth: 900 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/student/dashboard')}>
            返回我的考试
          </Button>
          <Title level={5} style={{ margin: 0 }}>成绩详情</Title>
        </div>
        <Result
          status="error"
          title="成绩加载失败"
          subTitle="可能是网络异常，请重试；若多次失败请联系任课老师"
          extra={[
            <Button type="primary" key="retry" icon={<ReloadOutlined />} onClick={() => setReloadTick((t) => t + 1)}>
              重试
            </Button>,
            <Button key="back" onClick={() => navigate('/student/dashboard')}>
              返回我的考试
            </Button>,
          ]}
        />
      </div>
    );
  }

  if (!submission) {
    return (
      <div className="page-container" style={{ maxWidth: 900 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/student/dashboard')}>
            返回我的考试
          </Button>
          <Title level={5} style={{ margin: 0 }}>成绩详情</Title>
        </div>
        <Card>
          <Empty description="未找到成绩">
            <Space>
              <Button type="primary" onClick={() => setReloadTick((t) => t + 1)}>重试</Button>
              <Button onClick={() => navigate('/student/dashboard')}>返回我的考试</Button>
            </Space>
          </Empty>
        </Card>
      </div>
    );
  }

  // 成绩查询详情页（/student/exam/:id/result）的返回按钮：
  // 已出分 -> 回到「成绩查询」列表；刚交卷未出分 -> 回到「我的考试」（可看到"已提交"状态）
  const handleBack = () =>
    navigate(submission.status === 'graded' ? '/student/history' : '/student/dashboard');

  const backHeader = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
      <Button type="text" icon={<ArrowLeftOutlined />} onClick={handleBack}>
        返回
      </Button>
      <Title level={5} style={{ margin: 0 }}>成绩详情</Title>
    </div>
  );

  if (submission.status !== 'graded') {
    return (
      <div className="page-container" style={{ maxWidth: 900 }}>
        {backHeader}
        <Card>
          <Result
            icon={<TrophyOutlined />}
            title="答卷已提交"
            subTitle="请等待教师完成评分后查看成绩"
          />
        </Card>
      </div>
    );
  }

  const totalScore = submission.totalScore ?? 0;
  const examTotal = submission.exam?.totalScore ?? 0;
  const passScore = submission.exam?.passScore ?? null;
  const passed = passScore !== null && passScore !== undefined ? totalScore >= passScore : null;

  const details = submission.details || [];
  const correctCount = details.filter((d) => detailStatus(d) === 'correct').length;
  const wrongCount = details.filter((d) => detailStatus(d) === 'wrong').length;
  const reviewCount = details.filter((d) => detailStatus(d) === 'review').length;
  const filteredDetails = detailFilter === 'all' ? details : details.filter((d) => detailStatus(d) === detailFilter);

  // 只展示真实教师评语（过滤历史遗留的系统文案）
  const teacherComment = isSystemComment(submission.graderComment) ? null : submission.graderComment;

  return (
    <div className="page-container" style={{ maxWidth: 900 }}>
      {backHeader}

      {/* ── 成绩总览：与全站一致的素色卡片 ── */}
      <Card>
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          <Text type="secondary" style={{ fontSize: 13 }}>考试名称</Text>
          <Title level={4} style={{ margin: '4px 0 10px' }}>{submission.exam?.title ?? '未命名考试'}</Title>
          {passed !== null && (
            <Tag
              icon={passed ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
              color={passed ? 'success' : 'error'}
              style={{ fontSize: 13, padding: '2px 12px' }}
            >
              {passed ? '通过' : '未通过'}
            </Tag>
          )}
        </div>
        <div style={{ margin: '20px 0 8px' }}>
          <Statistic
            title="总分"
            value={totalScore}
            suffix={<Text type="secondary" style={{ fontSize: 14, ...tabular }}>/ {examTotal}</Text>}
            prefix={<TrophyOutlined />}
            valueStyle={{ ...tabular }}
            style={{ textAlign: 'center' }}
          />
          {passScore !== null && passScore !== undefined && (
            <div style={{ marginTop: 8, textAlign: 'center', color: '#8c8c8c', fontSize: 13, ...tabular }}>
              及格线 {passScore} 分
            </div>
          )}
        </div>

        {teacherComment && (
          <div
            style={{
              marginTop: 8,
              padding: '12px 16px',
              borderRadius: 8,
              background: '#fafafa',
              display: 'flex',
              gap: 10,
              alignItems: 'flex-start',
            }}
          >
            <CommentOutlined style={{ color: '#8c8c8c', marginTop: 3 }} />
            <div>
              <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 2 }}>教师评语</div>
              <div style={{ fontSize: 14, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{teacherComment}</div>
            </div>
          </div>
        )}
      </Card>

      {/* ── 逐题得分：仅题名与得分，不展示判分规则明细 ── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '24px 0 12px', flexWrap: 'wrap', gap: 8 }}>
        <Title level={5} style={{ margin: 0 }}>逐题得分</Title>
        {details.length > 0 && (
          <Segmented
            value={detailFilter}
            onChange={(v) => setDetailFilter(v as typeof detailFilter)}
            options={[
              { label: `全部 ${details.length}`, value: 'all' },
              { label: `通过 ${correctCount}`, value: 'correct' },
              { label: `未通过 ${wrongCount}`, value: 'wrong' },
              ...(reviewCount > 0 ? [{ label: `待定分 ${reviewCount}`, value: 'review' as const }] : []),
            ]}
          />
        )}
      </div>
      {filteredDetails.length === 0 ? (
        <Card><Empty description={detailFilter === 'all' ? '暂无得分明细' : '该分类下没有题目'} /></Card>
      ) : (
        <div style={{ background: '#fff', border: '1px solid #f0f0f0', borderRadius: 8, overflow: 'hidden' }}>
          {filteredDetails.map((detail, i) => {
            const qScore = detail.question?.score ?? 0;
            const dScore = detail.score ?? 0;
            const status = detailStatus(detail);

            return (
              <div
                key={detail.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '13px 20px',
                  minHeight: 48,
                  borderTop: i > 0 ? '1px solid #f5f5f5' : undefined,
                }}
              >
                <span style={{ color: '#8c8c8c', ...tabular }}>{String(i + 1).padStart(2, '0')}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>
                  {detail.question?.title ?? '未命名题目'}
                </span>
                {status === 'review' ? (
                  <Tag icon={<ExclamationCircleOutlined />} color="warning" style={{ marginInlineEnd: 0 }}>
                    待定分
                  </Tag>
                ) : (
                  <Tag
                    icon={status === 'correct' ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                    color={status === 'correct' ? 'success' : 'error'}
                    style={{ ...tabular, marginInlineEnd: 0 }}
                  >
                    {dScore}/{qScore} 分
                  </Tag>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

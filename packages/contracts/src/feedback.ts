import { z } from "zod";

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ code: z.number(), message: z.string(), data: data.nullable() });
const emptyQuery = z.object({});

/**
 * AWBotDSH 提建议：桌面端所有功能界面右上角的统一入口。
 * 建议落库后自动投递到平台管理员 AI 客服的访客会话，由 AI 员工自动接待；
 * 投递失败时保留记录并给管理员补一条站内通知，不阻塞用户提交。
 */
export const feedbackSuggestionSchema = z.object({
  /** 建议功能模块（用户填写，如「消息中心」「Drama」）。 */
  module: z.string().trim().min(1).max(80),
  /** 建议内容正文。 */
  content: z.string().trim().min(1).max(4000),
  /** 客户端幂等键：同一次提交重试只落一条记录。 */
  clientRequestId: z.string().max(64).optional(),
});

export type FeedbackSuggestionInput = z.infer<typeof feedbackSuggestionSchema>;

export const feedbackSuggestionResultSchema = z.object({
  id: z.number(),
  /** 是否已投递到管理员 AI 客服会话。 */
  synced: z.boolean(),
  /** 管理员 AI 客服会话编号；未投递时为空。 */
  conversationId: z.number().nullable(),
  /** 面向用户的结果说明。 */
  message: z.string(),
});

export type FeedbackSuggestionResult = z.infer<
  typeof feedbackSuggestionResultSchema
>;

export const feedbackEndpoints = {
  Feedback_suggest: {
    method: "post" as const,
    path: "/enterprise/feedback/suggestions",
    params: z.object({}),
    query: emptyQuery,
    body: feedbackSuggestionSchema,
    response: envelope(feedbackSuggestionResultSchema),
  },
};

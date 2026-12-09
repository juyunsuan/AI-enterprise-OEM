import { z } from "zod";

/**
 * 「联系我们」公开页：平台管理员在系统设置里用富文本编辑，未登录访客也能查看。
 * html 已在保存与渲染两侧按富文本白名单清洗（允许图片），updatedAt 仅用于后台展示。
 */
export const contactPageSchema = z.object({
  title: z.string(),
  html: z.string(),
  updatedAt: z.string(),
});
export type ContactPage = z.infer<typeof contactPageSchema>;

export const DEFAULT_CONTACT_PAGE: ContactPage = {
  title: "联系我们",
  html:
    "<p>如需咨询、合作或反馈问题，欢迎通过以下方式与我们联系。</p>" +
    "<p>邮箱：service@example.com</p>" +
    "<p>电话：400-000-0000</p>",
  updatedAt: "",
};
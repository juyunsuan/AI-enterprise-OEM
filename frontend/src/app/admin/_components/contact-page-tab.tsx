"use client";

import { App, Button, Form, Input } from "antd";
import { useEffect } from "react";
import { contactPageApi } from "@/api/contact-page";
import { HtmlField } from "@/app/brand-mall/_components/html-field";
import { Panel } from "@/components/ui/panel";
import { PermissionNotice, useAdminData } from "./common";

type Draft = { title: string; html: string };

/**
 * 联系我们（系统设置页签）：管理员编辑公开页 /contact 的标题与富文本正文，
 * 正文支持插入图片（上传到本站 OSS，返回公网直链）。
 */
export function ContactPageTab() {
  const { message } = App.useApp();
  const [form] = Form.useForm<Draft>();
  const { data, denied, loading, reload } = useAdminData(
    "contact-page",
    (signal) => contactPageApi.adminGet({ signal }),
  );

  useEffect(() => {
    if (data) {
      form.setFieldsValue({ title: data.title, html: data.html });
    }
  }, [data, form]);

  const save = async () => {
    const values = await form.validateFields();
    try {
      await contactPageApi.adminSave({
        title: values.title.trim(),
        html: values.html || "",
      });
      message.success("联系我们已保存");
      await reload();
    } catch (error) {
      message.error((error as Error).message || "保存失败");
    }
  };

  return (
    <>
      <PermissionNotice denied={denied} />
      <Panel
        title="联系我们"
        titleBadge={
          <span className="text-12 muted">
            公开页 /contact；{data?.updatedAt ? `最近保存 ${data.updatedAt.slice(0, 16).replace("T", " ")}` : "尚未保存"}
          </span>
        }
        extra={
          <Button type="primary" loading={loading} onClick={() => void save()}>
            保存
          </Button>
        }
      >
        <Form form={form} layout="vertical" initialValues={{ title: "", html: "" }}>
          <Form.Item
            name="title"
            label="页面标题"
            rules={[{ required: true, whitespace: true, message: "请填写页面标题" }]}
          >
            <Input maxLength={120} placeholder="例如：联系我们" />
          </Form.Item>
          <Form.Item name="html" label="正文（富文本，支持图片与附件）">
            <HtmlField
              minHeight={320}
              onUploadImage={async (file) => {
                const result = await contactPageApi.uploadImage(file);
                return result.url;
              }}
              onUploadFile={async (file) => {
                const result = await contactPageApi.uploadFile(file);
                return { url: result.url, name: result.fileName };
              }}
            />
          </Form.Item>
        </Form>
      </Panel>
    </>
  );
}
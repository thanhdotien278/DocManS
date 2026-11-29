"use client";

import { Dialog } from "@/components/ui/dialog";
import { useEffect, useRef, useState } from "react";
import { Archive, BookPlus, Pencil, Save, Trash2, X } from "lucide-react";
import { createCatalogItem, loadCatalogItems, softDeleteCatalogItem, updateCatalogItem, type CatalogItem } from "@/lib/admin-api";
import { EmptyState } from "@/components/ui/empty-state";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { useI18n } from "@/lib/i18n";

const catalogTypes = [
  { value: "research-field", label: "Lĩnh vực nghiên cứu" },
  { value: "proposal-type", label: "Loại hồ sơ" },
  { value: "proposal-nature", label: "Tính chất đề tài" },
  { value: "priority", label: "Mức ưu tiên" },
  { value: "report-type", label: "Loại báo cáo" },
  { value: "scoring-criterion", label: "Tiêu chí chấm điểm" }
];

export function AdminCatalogsPanel() {
  const { t, tf } = useI18n();
  const [showCreate, setShowCreate] = useState(false);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [selectedType, setSelectedType] = useState(catalogTypes[0].value);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingItem, setEditingItem] = useState<CatalogItem | null>(null);
  const selectedTypeRef = useRef(selectedType);

  async function refresh(type = selectedType) {
    const requestType = type;
    setState("loading");
    try {
      const nextItems = await loadCatalogItems(requestType);
      if (requestType !== selectedTypeRef.current) {
        return;
      }
      setItems(nextItems);
      setState("ready");
    } catch {
      if (requestType === selectedTypeRef.current) {
        setState("error");
      }
    }
  }

  useEffect(() => {
    selectedTypeRef.current = selectedType;
    void refresh(selectedType);
  }, [selectedType]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError("");
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const input = {
      type: selectedType,
      code: String(form.get("code") ?? "").trim(),
      name: String(form.get("name") ?? "").trim(),
      description: String(form.get("description") ?? "").trim()
    };

    if (!input.code || !input.name) {
      setFormError(t("Vui lòng nhập mã và tên danh mục."));
      return;
    }

    setIsSubmitting(true);
    try {
      await createCatalogItem(input);
      if (formElement.isConnected) {
        formElement.reset();
      }
      setMessage(t("Đã thêm danh mục dùng chung."));
      await refresh(selectedType);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể thêm danh mục."));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingItem) {
      return;
    }

    setFormError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const input = {
      name: String(form.get("name") ?? "").trim(),
      description: String(form.get("description") ?? "").trim()
    };

    if (!input.name) {
      setFormError(t("Vui lòng nhập tên danh mục."));
      return;
    }

    setIsSubmitting(true);
    try {
      await updateCatalogItem(editingItem.id, input);
      setEditingItem(null);
      setMessage(t("Đã cập nhật danh mục dùng chung."));
      await refresh(selectedType);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể cập nhật danh mục."));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleStatus(item: CatalogItem, status: "active" | "inactive" | "archived") {
    setFormError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      await updateCatalogItem(item.id, { status });
      setMessage(status === "active" ? t("Đã kích hoạt danh mục.") : status === "inactive" ? t("Đã ngừng dùng danh mục.") : t("Đã lưu trữ danh mục."));
      await refresh(selectedType);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể cập nhật trạng thái."));
    } finally {
      setIsSubmitting(false);
    }
  }

  function renderStatusActions(item: CatalogItem) {
    if (item.status === "archived") {
      return (
        <button className="button" type="button" onClick={() => void handleStatus(item, "active")} disabled={isSubmitting}>
          {t("Khôi phục")}
        </button>
      );
    }

    return (
      <>
        <button
          className={item.status === "active" ? "button danger" : "button"}
          type="button"
          onClick={() => void handleStatus(item, item.status === "active" ? "inactive" : "active")}
          disabled={isSubmitting}
        >
          {item.status === "active" ? t("Ngừng dùng") : t("Kích hoạt")}
        </button>
        <button className="button" type="button" onClick={() => void handleStatus(item, "archived")} disabled={isSubmitting}>
          <Archive size={16} aria-hidden="true" />
          {t("Lưu trữ")}
        </button>
      </>
    );
  }

  async function handleDelete(item: CatalogItem) {
    const confirmed = window.confirm(tf("Xóa mềm danh mục \"{name}\"?", { name: item.name }));
    if (!confirmed) {
      return;
    }

    setFormError("");
    setMessage("");
    setIsSubmitting(true);
    try {
      await softDeleteCatalogItem(item.id);
      if (editingItem?.id === item.id) {
        setEditingItem(null);
      }
      setMessage(t("Đã xóa mềm danh mục dùng chung."));
      await refresh(selectedType);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("Không thể xóa mềm danh mục."));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="grid">
      <SectionCard action={<button className="button primary" type="button" onClick={() => { setFormError(""); setMessage(""); setEditingItem(null); setShowCreate(true); }}>{t("Thêm danh mục")}</button>} title={t("Danh mục dùng chung")} subtitle={t("Quản lý các giá trị nền dùng chung cho nghiệp vụ")}>
        <div className="filter-bar compact">
          <label className="filter-field">
            <span>{t("Loại danh mục")}</span>
            <select value={selectedType} onChange={(event) => setSelectedType(event.target.value)}>
              {catalogTypes.map((type) => (
                <option key={type.value} value={type.value}>
                  {t(type.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {state === "loading" ? <p className="state-message">{t("Đang tải danh mục...")}</p> : null}
        {state === "error" ? <p className="state-message error">{t("Không thể tải danh mục.")}</p> : null}
        {state === "ready" && items.length === 0 ? (
          <EmptyState title={t("Chưa có giá trị")} message={t("Thêm giá trị đầu tiên cho loại danh mục đang chọn.")} />
        ) : null}
        {state === "ready" && items.length > 0 ? (
          <>
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t("Danh sách danh mục")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t("Mã")}</th>
                    <th>{t("Tên")}</th>
                    <th>{t("Mô tả")}</th>
                    <th>{t("Trạng thái")}</th>
                    <th>{t("Thao tác")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <span className="record-title">{item.code}</span>
                      </td>
                      <td>{item.name}</td>
                      <td>{item.description || t("Không có")}</td>
                      <td>
                        <StatusBadge status={item.status} />
                      </td>
                      <td>
                        <div className="row-actions">
                          <button className="button icon-button" type="button" onClick={() => { setFormError(""); setMessage(""); setEditingItem(item); }} disabled={isSubmitting} title={t("Sửa danh mục")}>
                            <Pencil size={16} aria-hidden="true" />
                          </button>
                          {renderStatusActions(item)}
                          <button className="button icon-button danger" type="button" onClick={() => void handleDelete(item)} disabled={isSubmitting} title={t("Xóa mềm")}>
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {items.map((item) => (
                <article className="list-card" key={item.id}>
                  <div className="list-card-header">
                    <div>
                      <span className="record-title">{item.name}</span>
                      <span className="record-meta">{item.code}</span>
                    </div>
                    <StatusBadge status={item.status} />
                  </div>
                  <span className="record-meta">{item.description || t("Không có mô tả")}</span>
                  <div className="row-actions">
                    <button className="button" type="button" onClick={() => { setFormError(""); setMessage(""); setEditingItem(item); }} disabled={isSubmitting}>
                      <Pencil size={16} aria-hidden="true" />
                      {t("Sửa")}
                    </button>
                    {renderStatusActions(item)}
                    <button className="button danger" type="button" onClick={() => void handleDelete(item)} disabled={isSubmitting}>
                      <Trash2 size={16} aria-hidden="true" />
                      {t("Xóa mềm")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        ) : null}
      </SectionCard>

      {showCreate || editingItem ? <Dialog className="form-dialog" label={editingItem ? t("Sửa danh mục") : t("Thêm danh mục")} onClose={() => { setShowCreate(false); setEditingItem(null); }}>
      <SectionCard action={<button className="button" type="button" onClick={() => { setShowCreate(false); setEditingItem(null); }}>{t("Đóng")}</button>} title={editingItem ? t("Sửa danh mục") : t("Thêm danh mục")} subtitle={t("Mã danh mục dùng chữ, số, dấu gạch ngang hoặc gạch dưới")}>
        <form className="admin-form" key={editingItem?.id ?? "create"} onSubmit={(event) => (editingItem ? void handleEdit(event) : void handleCreate(event))}>
          <label className="field">
            <span>{t("Mã danh mục")}</span>
            <input name="code" defaultValue={editingItem?.code ?? ""} disabled={Boolean(editingItem)} />
          </label>
          <label className="field">
            <span>{t("Tên hiển thị")}</span>
            <input name="name" defaultValue={editingItem?.name ?? ""} />
          </label>
          <label className="field">
            <span>{t("Mô tả")}</span>
            <textarea name="description" rows={4} defaultValue={editingItem?.description ?? ""} />
          </label>
          {formError ? <p className="form-error">{formError}</p> : null}
          {message ? <p className="state-message success">{message}</p> : null}
          <button className="button primary" type="submit" disabled={isSubmitting}>
            {isSubmitting ? <Save size={16} aria-hidden="true" /> : <BookPlus size={16} aria-hidden="true" />}
            {isSubmitting ? t("Đang lưu") : editingItem ? t("Lưu thay đổi") : t("Thêm danh mục")}
          </button>
          {editingItem ? (
            <button className="button" type="button" onClick={() => setEditingItem(null)} disabled={isSubmitting}>
              <X size={16} aria-hidden="true" />
              {t("Hủy sửa")}
            </button>
          ) : null}
        </form>
      </SectionCard>
      </Dialog> : null}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Pencil, Trash2, Plus, X } from "lucide-react";

import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { ErrorText } from "@/components/ui/error-text";
import { Select } from "@/components/ui/select";
import { Eyebrow } from "@/components/ui/eyebrow";
import { apiFetch, ApiError } from "@/lib/api";
import { translateApiError } from "@/lib/error-messages";

type SourceMode = "dataset_column" | "rate_metric" | "manual";

type ManualEntry = { amount: number; start_date: string; end_date: string };

type ChannelConfig = {
  cost_column?: string | null;
  rate_value?: number | null;
  metric_column?: string | null;
  entries?: ManualEntry[] | null;
};

type InvestmentChannel = {
  id: string;
  dataset_id: string;
  name: string;
  source_mode: SourceMode;
  config: ChannelConfig;
  proxy_variable?: string | null;
  created_at: string;
};

const NO_PROXY = "__none__";

function emptyForm() {
  return {
    name: "",
    source_mode: "dataset_column" as SourceMode,
    cost_column: "",
    rate_value: "",
    metric_column: "",
    entries: [{ amount: "", start_date: "", end_date: "" }] as { amount: string; start_date: string; end_date: string }[],
    proxy_variable: NO_PROXY,
  };
}

export function InvestmentChannels({
  datasetId,
  variableNames,
  datasetColumns,
  canEdit,
}: {
  datasetId: string | null;
  variableNames: string[];
  datasetColumns: { name: string; dtype: string }[];
  canEdit: boolean;
}) {
  const t = useTranslations("transform.investmentChannels");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const tToasts = useTranslations("transform.investmentChannels.toasts");
  const SOURCE_MODE_LABEL: Record<SourceMode, string> = {
    dataset_column: t("sourceModeDatasetColumn"),
    rate_metric: t("sourceModeRateMetric"),
    manual: t("sourceModeManual"),
  };
  const [channels, setChannels] = useState<InvestmentChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<InvestmentChannel | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [heroXVars, setHeroXVars] = useState<string[] | null>(null);

  const fetchChannels = useCallback(async () => {
    if (!datasetId) {
      setChannels([]);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<InvestmentChannel[]>(`/economics/channels?dataset_id=${datasetId}`);
      setChannels(data);
    } catch (error) {
      toast.error(error instanceof ApiError ? translateApiError(error, tErrors) : tToasts("loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [datasetId, tErrors, tToasts]);

  useEffect(() => {
    fetchChannels();
  }, [fetchChannels]);

  useEffect(() => {
    if (!datasetId) {
      setHeroXVars(null);
      return;
    }
    apiFetch<{ role: string; x_vars: string[] }[]>(`/models?dataset_id=${datasetId}`)
      .then((models) => {
        const hero = models.find((m) => m.role === "hero");
        setHeroXVars(hero ? hero.x_vars : null);
      })
      .catch(() => setHeroXVars(null));
  }, [datasetId]);

  // Proxy variable options are scoped to the current hero model's x_vars, when one exists —
  // picking a variable outside the winning model silently misaligns economics (the channel would
  // show as non-modeled). Falls back to every dataset variable when there's no hero yet, or when
  // the channel's already-saved proxy isn't (or is no longer) one of the hero's x_vars, so editing
  // an existing misaligned channel doesn't hide its current value.
  const proxyOptions = useMemo(() => {
    if (!heroXVars) return variableNames;
    const options = new Set(heroXVars);
    if (form.proxy_variable !== NO_PROXY) options.add(form.proxy_variable);
    return variableNames.filter((name) => options.has(name));
  }, [heroXVars, variableNames, form.proxy_variable]);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setFormError("");
    setModalOpen(true);
  };

  const openEdit = (channel: InvestmentChannel) => {
    setEditingId(channel.id);
    setForm({
      name: channel.name,
      source_mode: channel.source_mode,
      cost_column: channel.config.cost_column || "",
      rate_value: channel.config.rate_value != null ? String(channel.config.rate_value) : "",
      metric_column: channel.config.metric_column || "",
      entries:
        channel.config.entries && channel.config.entries.length
          ? channel.config.entries.map((e) => ({ amount: String(e.amount), start_date: e.start_date, end_date: e.end_date }))
          : [{ amount: "", start_date: "", end_date: "" }],
      proxy_variable: channel.proxy_variable || NO_PROXY,
    });
    setFormError("");
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingId(null);
    setFormError("");
  };

  const addEntryRow = () => {
    setForm((prev) => ({ ...prev, entries: [...prev.entries, { amount: "", start_date: "", end_date: "" }] }));
  };

  const removeEntryRow = (index: number) => {
    setForm((prev) => ({ ...prev, entries: prev.entries.filter((_, i) => i !== index) }));
  };

  const updateEntry = (index: number, field: "amount" | "start_date" | "end_date", value: string) => {
    setForm((prev) => ({
      ...prev,
      entries: prev.entries.map((entry, i) => (i === index ? { ...entry, [field]: value } : entry)),
    }));
  };

  const buildConfig = (): ChannelConfig | null => {
    if (form.source_mode === "dataset_column") {
      if (!form.cost_column) return null;
      return { cost_column: form.cost_column };
    }
    if (form.source_mode === "rate_metric") {
      const rate = parseFloat(form.rate_value);
      if (!form.metric_column || !Number.isFinite(rate)) return null;
      return { rate_value: rate, metric_column: form.metric_column };
    }
    const entries = form.entries
      .filter((e) => e.amount && e.start_date && e.end_date)
      .map((e) => ({ amount: parseFloat(e.amount), start_date: e.start_date, end_date: e.end_date }));
    if (!entries.length) return null;
    return { entries };
  };

  const handleSubmit = async () => {
    const name = form.name.trim();
    if (!name) {
      setFormError(t("nameRequired"));
      return;
    }
    const config = buildConfig();
    if (!config) {
      setFormError(t("configIncomplete"));
      return;
    }
    setSaving(true);
    setFormError("");
    try {
      const proxy_variable = form.proxy_variable === NO_PROXY ? null : form.proxy_variable;
      if (editingId) {
        await apiFetch(`/economics/channels/${editingId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            source_mode: form.source_mode,
            config,
            proxy_variable,
            unset_proxy_variable: proxy_variable === null,
          }),
        });
        toast.success(tToasts("updated", { name }));
      } else {
        await apiFetch("/economics/channels", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dataset_id: datasetId, name, source_mode: form.source_mode, config, proxy_variable }),
        });
        toast.success(tToasts("created", { name }));
      }
      closeModal();
      fetchChannels();
    } catch (error: any) {
      setFormError(translateApiError(error, tErrors));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteLoading(true);
    try {
      await apiFetch(`/economics/channels/${deleteTarget.id}`, { method: "DELETE" });
      toast.success(tToasts("deleted", { name: deleteTarget.name }));
      setDeleteTarget(null);
      fetchChannels();
    } catch (error: any) {
      toast.error(error instanceof ApiError ? translateApiError(error, tErrors) : tToasts("deleteFailed"));
    } finally {
      setDeleteLoading(false);
    }
  };

  const columnOptions = useMemo(() => datasetColumns.map((c) => c.name), [datasetColumns]);

  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between">
        <CardHeader title={t("title")} subtitle={t("subtitle")} />
        <Button
          size="sm"
          onClick={openCreate}
          disabled={!canEdit || !datasetId}
          title={!canEdit ? tCommon("readOnlyTooltip") : undefined}
        >
          <Plus size={14} className="mr-1 inline" /> {t("add")}
        </Button>
      </div>

      {loading ? (
        <p className="text-sm text-muted">{t("loading")}</p>
      ) : channels.length === 0 ? (
        <p className="text-sm text-muted">{t("emptyDescription")}</p>
      ) : (
        <div className="space-y-2">
          {channels.map((channel) => (
            <div
              key={channel.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3 text-sm"
            >
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <span className="font-medium">{channel.name}</span>
                <Badge>{SOURCE_MODE_LABEL[channel.source_mode]}</Badge>
                {channel.proxy_variable ? (
                  <Badge variant="success">{t("proxyBadge", { name: channel.proxy_variable })}</Badge>
                ) : (
                  <Badge variant="warning">{t("notModeledBadge")}</Badge>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="rounded-full p-1.5 text-muted hover:text-accent disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={() => openEdit(channel)}
                  disabled={!canEdit}
                  title={!canEdit ? tCommon("readOnlyTooltip") : t("edit")}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="rounded-full p-1.5 text-muted hover:text-bad disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={() => setDeleteTarget(channel)}
                  disabled={!canEdit}
                  title={!canEdit ? tCommon("readOnlyTooltip") : t("delete")}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={closeModal} title={editingId ? t("modalTitleEdit") : t("modalTitleCreate")}>
        <div className="space-y-4">
          <div className="space-y-2">
            <Eyebrow>{t("nameLabel")}</Eyebrow>
            <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} placeholder={t("namePlaceholder")} />
          </div>

          <div className="space-y-2">
            <Eyebrow>{t("sourceLabel")}</Eyebrow>
            <Select
              value={form.source_mode}
              onChange={(e) => setForm((p) => ({ ...p, source_mode: e.target.value as SourceMode }))}
            >
              <option value="dataset_column">{t("sourceModeDatasetColumn")}</option>
              <option value="rate_metric">{t("sourceModeRateMetric")}</option>
              <option value="manual">{t("sourceModeManual")}</option>
            </Select>
          </div>

          {form.source_mode === "dataset_column" && (
            <div className="space-y-2">
              <Eyebrow>{t("costColumnLabel")}</Eyebrow>
              <div>
                <Input
                  list="channel-cost-columns"
                  value={form.cost_column}
                  onChange={(e) => setForm((p) => ({ ...p, cost_column: e.target.value }))}
                  placeholder={t("costColumnPlaceholder")}
                />
                <datalist id="channel-cost-columns">
                  {columnOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
            </div>
          )}

          {form.source_mode === "rate_metric" && (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <Eyebrow>{t("rateLabel")}</Eyebrow>
                <Input
                  type="number"
                  step="0.0001"
                  value={form.rate_value}
                  onChange={(e) => setForm((p) => ({ ...p, rate_value: e.target.value }))}
                  placeholder="0.05"
                />
              </div>
              <div className="space-y-2">
                <Eyebrow>{t("metricColumnLabel")}</Eyebrow>
                <div>
                  <Input
                    list="channel-metric-columns"
                    value={form.metric_column}
                    onChange={(e) => setForm((p) => ({ ...p, metric_column: e.target.value }))}
                    placeholder={t("metricColumnPlaceholder")}
                  />
                  <datalist id="channel-metric-columns">
                    {columnOptions.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>
              </div>
            </div>
          )}

          {form.source_mode === "manual" && (
            <div className="space-y-2">
              <Eyebrow>{t("manualPeriodsLabel")}</Eyebrow>
              <div className="space-y-2">
                {form.entries.map((entry, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <NumberInput
                      placeholder={t("amountPlaceholder")}
                      value={entry.amount === "" ? null : Number(entry.amount)}
                      onValueChange={(next) => updateEntry(index, "amount", next === null ? "" : String(next))}
                      className="w-32"
                    />
                    <Input
                      type="date"
                      value={entry.start_date}
                      onChange={(e) => updateEntry(index, "start_date", e.target.value)}
                    />
                    <Input
                      type="date"
                      value={entry.end_date}
                      onChange={(e) => updateEntry(index, "end_date", e.target.value)}
                    />
                    <button
                      type="button"
                      className="rounded-full p-1.5 text-muted hover:text-bad"
                      onClick={() => removeEntryRow(index)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <Button variant="ghost" size="sm" onClick={addEntryRow}>
                <Plus size={14} className="mr-1 inline" /> {t("addPeriod")}
              </Button>
            </div>
          )}

          <div className="space-y-2">
            <Eyebrow>{t("proxyLabel")}</Eyebrow>
            <Select
              value={form.proxy_variable}
              onChange={(e) => setForm((p) => ({ ...p, proxy_variable: e.target.value }))}
            >
              <option value={NO_PROXY}>{t("proxyNone")}</option>
              {proxyOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted">
              {t("proxyHelp")}
              {heroXVars && ` ${t("proxyHeroNote")}`}
            </p>
          </div>

          {formError && <ErrorText className="text-sm">{formError}</ErrorText>}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeModal} disabled={saving}>
              {tCommon("cancel")}
            </Button>
            <Button onClick={handleSubmit} disabled={saving}>
              {saving ? t("saving") : editingId ? t("save") : t("create")}
            </Button>
          </div>
        </div>
      </Modal>

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center px-4">
          <div className="w-full max-w-md rounded-2xl bg-surface p-6 shadow-lg space-y-4">
            <h3 className="text-lg font-semibold">{t("deleteTitle", { name: deleteTarget.name })}</h3>
            <ErrorText className="text-xs">{t("deleteBody")}</ErrorText>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={deleteLoading}>
                {tCommon("cancel")}
              </Button>
              <Button variant="danger" onClick={confirmDelete} disabled={deleteLoading}>
                {deleteLoading ? t("deleting") : t("deleteConfirm")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

'use client';

import React from 'react';
import type { AnyDiagramConfig, UniversalGraphV2 } from '@/lib/universal-graph';
import type { UiLanguage } from '@/lib/types';
import { UniversalGraphEditor } from '@/components/diagrams/UniversalGraphEditor';

interface DiagramConfigEditorProps {
  value: AnyDiagramConfig | null;
  onChange: (next: UniversalGraphV2 | null) => void;
  editLang: UiLanguage;
  uiLang: UiLanguage;
  toggleLabel: string;
}

export function DiagramConfigEditor({
  value,
  onChange,
  editLang,
  uiLang,
  toggleLabel,
}: DiagramConfigEditorProps) {
  return (
    <UniversalGraphEditor
      value={value}
      onChange={onChange}
      editLang={editLang}
      uiLang={uiLang}
      toggleLabel={toggleLabel}
    />
  );
}

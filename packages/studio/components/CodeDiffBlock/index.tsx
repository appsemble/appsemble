import { editor } from 'monaco-editor/esm/vs/editor/editor.api.js';
import { type ReactNode, useEffect, useRef } from 'react';

import '../MonacoEditor/contributions.js';

interface CodeBlockProps {
  /**
   * A class name to add to the `div` element.
   */
  readonly className?: string;

  /**
   * The code to use as the original code before modification.
   */
  readonly original: string;

  /**
   * Modified version of the code.
   */
  readonly modified: string;

  /**
   * The language to use for highlighting the code.
   */
  readonly language: string;
}

/**
 * Render a code diff block using syntax highlighting based on Monaco editor.
 */
export function CodeDiffBlock({
  className,
  language,
  modified,
  original,
}: CodeBlockProps): ReactNode {
  const ref = useRef<HTMLDivElement>(undefined);

  useEffect(() => {
    const ed = editor.createDiffEditor(ref.current, {
      automaticLayout: true,
      enableSplitViewResizing: false,
      renderSideBySide: true,
      minimap: { enabled: false },
      readOnly: true,
    });
    ed.setModel({
      original: editor.createModel(original, language),
      modified: editor.createModel(modified, language),
    });

    return () => ed.dispose();
  }, [original, language, modified]);

  return <div className={className} ref={ref} />;
}

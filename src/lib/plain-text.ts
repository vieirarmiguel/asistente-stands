// Telegram recibe texto plano (sin parse_mode): el markdown se vería con asteriscos.
// Aunque el prompt lo pide, los modelos pequeños lo usan igual: lo limpiamos en código.
export function toPlainText(text: string): string {
  return text
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, '$1') // bloques de código
    .replace(/\*\*(.+?)\*\*/g, '$1') // **negrita**
    .replace(/__(.+?)__/g, '$1') // __negrita__
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2') // *cursiva*
    .replace(/`([^`\n]+)`/g, '$1') // `código`
    .replace(/^#{1,6}\s+/gm, '') // # títulos
    .replace(/^[ \t]*[-*][ \t]+/gm, '• ') // viñetas (sin cruzar líneas)
    .replace(/^-{3,}[ \t]*$/gm, '') // ---
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

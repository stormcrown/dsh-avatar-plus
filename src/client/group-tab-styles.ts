/** 群聊页（右侧边栏 TAB）的样式。 */
export const GROUP_TAB_STYLES = `
.dsh-av-tab{display:flex;flex-direction:column;height:100%;min-height:0;position:relative;
  color:var(--dsw-alias-label-primary,#ddd);font-family:var(--g-family,system-ui)}
.dsh-av-tab-head{display:flex;align-items:center;gap:8px;padding:6px 10px;flex:none;
  border-bottom:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25))}
.dsh-av-tab-title{font-weight:600;font-size:12px}
.dsh-av-tab-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#999);margin-left:auto;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-av-tab-refresh{font-size:11px;padding:2px 8px;border-radius:6px;cursor:pointer;flex:none;
  border:1px solid var(--dsw-alias-border-l1,#555);background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03));
  color:var(--dsw-alias-label-primary,#ddd)}
.dsh-av-tab-refresh:hover{border-color:var(--dsw-alias-brand-primary,#4a9eff)}
.dsh-av-tab-feed{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;
  display:flex;flex-direction:column;gap:8px;padding:10px}
.dsh-av-tab-empty{margin:auto;font-size:12px;color:var(--dsw-alias-label-secondary,#999);text-align:center;padding:24px 10px}

/* 消息行：我和主 AI 靠左、子智能体靠右；名字在气泡上方 */
.dsh-av-msg{display:flex;gap:8px;align-items:flex-start;width:100%;box-sizing:border-box}
.dsh-av-msg-left{flex-direction:row}
.dsh-av-msg-right{flex-direction:row-reverse}
.dsh-av-msg-event{opacity:.92}
.dsh-av-msg-avatar{width:var(--g-avatar,24px);height:var(--g-avatar,24px);flex:none;border-radius:50%;overflow:hidden;
  display:flex;align-items:center;justify-content:center;
  background:var(--dsw-alias-bg-layer-1,#222);border:1px solid var(--dsw-alias-border-l1,#555)}
.dsh-av-msg-avatar img{width:100%;height:100%;object-fit:cover;display:block}
.dsh-av-msg-initial{font-size:calc(var(--g-font,12px) * .9);font-weight:600;color:#fff}
.dsh-av-msg-col{display:flex;flex-direction:column;min-width:0;flex:0 1 auto;
  max-width:calc(var(--g-width,92%) - var(--g-avatar,24px) - 8px)}
.dsh-av-msg-right .dsh-av-msg-col{align-items:flex-end}
.dsh-av-msg-head{display:flex;align-items:baseline;gap:6px;margin:0 2px 3px;max-width:100%}
.dsh-av-msg-name{font-size:var(--g-name-size,12px);font-family:var(--g-name-family,inherit);
  color:var(--g-name-color,var(--dsw-alias-label-secondary,#999));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-av-msg-time{font-size:calc(var(--g-name-size,12px) - 2px);color:var(--dsw-alias-label-tertiary,#888);flex:none}
.dsh-av-msg-bubble{min-width:0;max-width:100%;
  background:var(--g-bubble,var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03)));
  border:1px solid var(--dsw-alias-border-l1,rgba(128,128,128,.25));border-radius:8px;padding:6px 9px;
  font-family:var(--g-family,system-ui);box-sizing:border-box}
.dsh-av-msg-event .dsh-av-msg-bubble{background:transparent;border-style:dashed}
.dsh-av-msg-text{font-size:var(--g-font,12px);line-height:1.55;white-space:pre-wrap;word-break:break-word}
.dsh-av-to-bottom{position:absolute;right:12px;bottom:12px;z-index:3;font-size:11px;padding:4px 10px;
  border-radius:12px;cursor:pointer;border:1px solid var(--dsw-alias-border-l1,#555);
  background:var(--dsw-alias-bg-overlay,#1b1b1b);color:var(--dsw-alias-label-primary,#ddd);opacity:.92}
.dsh-av-to-bottom:hover{opacity:1}
`

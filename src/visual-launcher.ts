import { createHash } from 'node:crypto'

const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
type Corner = typeof corners[number]

export interface LauncherOptions {
  /** false 时不注入悬浮入口，仍可直接访问 /__agent-eyes。 */
  launcher?: boolean
  /** 项目默认位置。浏览器中可临时覆盖，默认右下角。 */
  position?: Corner
  /** 各边距视口的像素数，默认 14。 */
  offset?: Partial<Record<'top' | 'bottom' | 'left' | 'right', number>>
}

export function launcherConfig(root: string, options: LauncherOptions) {
  const project = createHash('sha256').update(root).digest('hex').slice(0, 16)
  const gap = (value = 14) => Number.isFinite(value) && value >= 0 ? value : 14
  const { top, bottom, left, right } = options.offset ?? {}
  return {
    key: 'agent-eyes:launcher:' + project,
    position: corners.find(corner => corner === options.position) ?? 'bottom-right',
    offset: { top: gap(top), bottom: gap(bottom), left: gap(left), right: gap(right) },
    enabled: options.launcher !== false,
  }
}
type Config = ReturnType<typeof launcherConfig>

// 两个文档共用配置和校验规则，绝不把任意项目路径或原始配置插进脚本。
function preferences(config: Config) {
  return `
const defaults=${JSON.stringify(config)};
const corners=${JSON.stringify(corners)};
function read(){
  let saved;
  try { saved=JSON.parse(localStorage.getItem(defaults.key)||'null') } catch {}
  return {
    visible:defaults.enabled && saved?.visible!==false,
    position:corners.includes(saved?.position)?saved.position:defaults.position
  };
}
window.addEventListener('storage',event=>{if(event.key===null||event.key===defaults.key) render()});
window.addEventListener('pageshow',()=>render());
`
}

export function launcherScript(config: Config) {
  return `${preferences(config)}
const link=document.createElement('a');
link.textContent='\\u25c9 Agent Eyes';
link.target='_blank';link.rel='noopener noreferrer';link.title='Agent Eyes';
link.style.cssText='all:initial;position:fixed;z-index:2147483646;padding:9px 14px;background:#0f172a;color:#a5f3fc;border:1px solid #0e7490;border-radius:20px;font:12px system-ui;cursor:pointer;box-shadow:0 4px 16px #0003';
function route(){link.href='/__agent-eyes?page='+encodeURIComponent(location.origin+location.pathname)}
function render(){
  const {visible,position}=read();
  if(!visible){link.remove();return}
  link.style.inset='auto';
  for(const edge of position.split('-')){
    const axis=edge==='top'||edge==='bottom'?'100dvh - 40px':'100vw - 130px';
    link.style[edge]='clamp(0px,'+defaults.offset[edge]+'px,'+axis+')';
  }
  if(!link.isConnected)document.body.appendChild(link);
}
route();
for(const event of ['pointerdown','focus','click','auxclick'])link.addEventListener(event,route);
render();`
}

export function launcherSettings(config: Config) {
  if (!config.enabled) return '<p class="hint">项目已通过 visual.launcher 关闭悬浮入口，仍可直接访问 /__agent-eyes。</p>'
  return `<section aria-label="悬浮入口设置">
  <div class="launcher">
    <label><input type="checkbox" id="launcher-visible" role="switch">显示悬浮入口</label>
    <label>位置<select id="launcher-position">
      <option value="top-left">左上角</option><option value="top-right">右上角</option>
      <option value="bottom-left">左下角</option><option value="bottom-right">右下角</option>
    </select></label>
    <button type="button" id="launcher-reset">恢复项目默认</button>
  </div>
  <p class="hint" id="launcher-note" role="status">更改会同步到当前浏览器中的项目页面。隐藏后可访问 <code>/__agent-eyes</code> 重新开启。</p>
</section>
<script type="module">
${preferences(config)}
const toggle=document.getElementById('launcher-visible');
const select=document.getElementById('launcher-position');
const note=document.getElementById('launcher-note');
const hint=note.textContent;
function render(){
  const {visible,position}=read();
  toggle.checked=visible;
  select.value=position;
}
function save(reset){
  try{
    if(reset)localStorage.removeItem(defaults.key);
    else localStorage.setItem(defaults.key,JSON.stringify({visible:toggle.checked,position:select.value}));
    note.textContent=hint;
  }catch{note.textContent='浏览器禁止保存本地设置，未能更改悬浮入口。'}
  render();
}
toggle.onchange=select.onchange=()=>save(false);
document.getElementById('launcher-reset').onclick=()=>save(true);
render();
</script>`
}

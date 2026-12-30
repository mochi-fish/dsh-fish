    // ---------------------------------------------------------------- 控制台里的样子
    // 上面那份 CSS 是单独一页时的；这一层只在控制台里生效（根上多一个 .con），照 DSH 自己设置页的尺寸画：
    // 小标题在外面，内容在 20px 圆角的框里，一行一项、右边是控件。
    // --ink、--dim、--stroke、--r-md 这些变量由外壳给，深浅色跟着宿主走。
    const LINE_BTN = '.dfish.con button:not(.famhd,.famfill,.chip,.tab,.sw,.step,.mem-refresh,.primary)'
    const CON_CSS = '\n' + `
.dfish.con{gap:calc(24px * var(--mfc-k,1));font-size:calc(13px * var(--mfc-k,1));line-height:calc(20px * var(--mfc-k,1));color:var(--ink)}
.dfish.con .page{display:flex;flex-direction:column;align-items:stretch;gap:calc(28px * var(--mfc-k,1))}
.dfish.con .sub{margin:calc(-12px * var(--mfc-k,1)) 0 0;font-size:calc(12px * var(--mfc-k,1));line-height:calc(18px * var(--mfc-k,1));color:var(--dim)}
.dfish.con .auto{margin:calc(-16px * var(--mfc-k,1)) 0 0;font-size:calc(12px * var(--mfc-k,1));line-height:calc(18px * var(--mfc-k,1));color:var(--dim)}

.dfish.con .card{display:flex;flex-direction:column;gap:calc(10px * var(--mfc-k,1));min-width:0;padding:0;border:0;border-radius:0;background:none}
.dfish.con .card>h3{margin:0;font-size:calc(13px * var(--mfc-k,1));line-height:calc(22px * var(--mfc-k,1));font-weight:500;letter-spacing:0;text-transform:none;color:var(--ink)}
.dfish.con .card>h3+.hint{margin:calc(-10px * var(--mfc-k,1)) 0 0;font-size:calc(12px * var(--mfc-k,1));line-height:calc(18px * var(--mfc-k,1));color:var(--dim)}
.dfish.con :is(.body,.mem-backend,details.card,.card.load-panel){padding:calc(16px * var(--mfc-k,1));border:.5px solid var(--stroke);border-radius:var(--r-xl);background:var(--card)}
.dfish.con .body{display:flex;flex-direction:column;gap:calc(14px * var(--mfc-k,1));min-width:0}
.dfish.con .body>*{min-width:0;margin-block:0!important}
.dfish.con .body>:is(button,.go,.faq-btn,img){align-self:flex-start}
.dfish.con h4{margin:0;font-size:calc(14px * var(--mfc-k,1))!important;line-height:calc(22px * var(--mfc-k,1));font-weight:500}
.dfish.con .body>h4:not(:first-child),.dfish.con .body>.layer+.layer{padding-top:calc(14px * var(--mfc-k,1));border-top:.5px solid var(--line)}
.dfish.con .body>h4+.hint{margin-top:calc(-10px * var(--mfc-k,1))!important}
.dfish.con .layer{margin:0}
.dfish.con .sub-card{display:flex;flex-direction:column;gap:calc(14px * var(--mfc-k,1));margin:0;padding-top:calc(14px * var(--mfc-k,1))}
.dfish.con .sub-card>*{margin-block:0!important}
.dfish.con .sub-card>:is(button,.go){align-self:flex-start}
.dfish.con .sub-card .grouphd{margin:0;font-size:calc(14px * var(--mfc-k,1));line-height:calc(22px * var(--mfc-k,1));color:var(--ink)}
.dfish.con .row[data-pair]{gap:14px 32px}
.dfish.con .row[data-pair]>.fld{flex:1 1 240px}
.dfish.con [style*="50%"]{corner-shape:round}
/* 卡里再套一张卡：不再描一层边，铺一块浅底 */
.dfish.con .card :is(.card,.pressure-metric){gap:6px;padding:12px 14px;border:0;border-radius:var(--r-lg);background:var(--module)}
.dfish.con .card .card .body{padding:0;border:0;border-radius:0;background:none}
/* 要你看一眼的几句：整块浅底，不用左边那条竖线 */
.dfish.con>.card.flag{gap:4px;margin:0;padding:12px 16px;border-radius:var(--r-lg);background:var(--module)}

.dfish.con .grid2,.dfish.con .grid2.two{display:flex;flex-direction:column;gap:14px}
.dfish.con .fld{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px 16px}
.dfish.con .fld>*{grid-column:1 / -1}
.dfish.con .fld>.fl{grid-column:1}
.dfish.con .fld>.fl+:is(.sw,.row,select){grid-column:2;justify-self:end;flex-wrap:nowrap}
.dfish.con .fld>.fl+.row~.dim{text-align:end}
.dfish.con .fld>button:not(.sw){justify-self:start}
.dfish.con .flabel{font-size:calc(14px * var(--mfc-k,1));line-height:calc(22px * var(--mfc-k,1))}
.dfish.con .fhint{font-size:calc(12px * var(--mfc-k,1));line-height:calc(18px * var(--mfc-k,1));color:var(--dim)}
.dfish.con :is(.body,.grid2,.advbody,.sub-card)>:is(.fld,.grid2,div:has(>.fld:only-child))+:is(.fld,.grid2,div:has(>.fld:only-child)){padding-top:calc(14px * var(--mfc-k,1));border-top:.5px solid var(--line)}

.dfish.con .rt{gap:calc(16px * var(--mfc-k,1));margin:0;font-size:calc(13px * var(--mfc-k,1));line-height:calc(20px * var(--mfc-k,1))}
.dfish.con .rt+.rt{padding-top:calc(10px * var(--mfc-k,1));border-top:.5px solid var(--line)}
.dfish.con .body>.rt+:is(.rt,div:has(>.rt)){margin-top:-4px!important}
.dfish.con .body>.rt+div:has(>.rt){padding-top:10px;border-top:.5px solid var(--line)}
.dfish.con div:not(.body)>.rt+.rt{margin-top:10px}
.dfish.con .rt>:first-child{opacity:1;color:var(--dim)}
.dfish.con .rt>:last-child{text-align:end}
.dfish.con .kv{gap:calc(8px * var(--mfc-k,1)) 20px;line-height:calc(20px * var(--mfc-k,1))}
.dfish.con .kv b{color:var(--dim)}

.dfish.con :is(.dim,.hint){font-size:calc(12px * var(--mfc-k,1));line-height:calc(18px * var(--mfc-k,1));color:var(--dim)}
.dfish.con .err{color:var(--bad)}
.dfish.con .ok{color:var(--good)}
.dfish.con .warn{margin:0;color:var(--warn)}
.dfish.con>:is(pre.err,pre.ok,.err.fail,.biliwarn){margin:0;padding:10px 16px;border:0;border-radius:var(--r-lg);font:inherit;font-size:13px;line-height:20px;color:var(--ink);background:color-mix(in srgb,var(--good) 10%,transparent)}
.dfish.con .news{margin:0;padding:calc(12px * var(--mfc-k,1)) calc(16px * var(--mfc-k,1));border:0;border-radius:var(--r-lg);background:color-mix(in srgb,var(--warn) 10%,transparent);font-size:calc(13px * var(--mfc-k,1));line-height:calc(20px * var(--mfc-k,1))}
.dfish.con .news strong{font-weight:500}
.dfish.con .news p{margin:4px 0 0}
.dfish.con .news button{margin-top:10px}
.dfish.con>:is(pre.err,.err.fail,.biliwarn){background:color-mix(in srgb,var(--bad) 8%,transparent)}
/* 「已保存」浮在上面：它两秒多就没，不能把底下的东西推来推去 */
.dfish.con>p.ok{position:sticky;top:12px;z-index:5;align-self:center;margin:0 0 -56px!important;padding:6px 14px;border-radius:999px;background:var(--dsw-alias-bg-overlay,var(--base));box-shadow:0 0 0 .5px var(--stroke),0 6px 20px rgba(0,0,0,.12)}

${LINE_BTN}{display:inline-flex;align-items:center;justify-content:center;gap:calc(6px * var(--mfc-k,1));height:calc(32px * var(--mfc-k,1));padding:0 calc(12px * var(--mfc-k,1));border:.5px solid var(--edge);border-radius:var(--r-md);font-size:calc(13px * var(--mfc-k,1));line-height:calc(20px * var(--mfc-k,1));color:var(--ink);white-space:nowrap}
${LINE_BTN}:hover:not(:disabled){border-color:var(--edge);background:var(--hover);color:var(--ink)}
.dfish.con button:disabled:not(.chip.her){opacity:.4}
.dfish.con button.primary{height:calc(32px * var(--mfc-k,1));border:0;border-radius:var(--r-md);background:var(--fill);color:var(--on-fill)}
.dfish.con button.primary:hover:not(:disabled){opacity:1;background:var(--fill-hover);color:var(--on-fill)}
.dfish.con :is(label.ghost,.go,.faq-btn){display:inline-flex;align-items:center;height:calc(32px * var(--mfc-k,1));padding:0 calc(12px * var(--mfc-k,1));border:.5px solid var(--edge);border-radius:var(--r-md);background:transparent;font-size:calc(13px * var(--mfc-k,1))!important;color:var(--ink)}
.dfish.con :is(label.ghost,.go,.faq-btn):hover{border-color:var(--edge);background:var(--hover);color:var(--ink)}
.dfish.con .step{width:calc(28px * var(--mfc-k,1));height:calc(28px * var(--mfc-k,1));border:.5px solid var(--edge);border-radius:var(--r-sm)}
.dfish.con .step:hover:not(:disabled){border-color:var(--edge);background:var(--hover);color:var(--ink)}
.dfish.con .sw{flex:none;width:36px;height:20px;border:0;corner-shape:round;background:var(--edge)}
.dfish.con .sw .knob{corner-shape:round;background:var(--dsw-alias-switch-thumb,#fff);box-shadow:none}
.dfish.con .sw.on{background:var(--fill)}
.dfish.con .sw.on .knob{left:18px;background:var(--on-fill)}
.dfish.con :is(input:is([type=text],[type=number],[type=time],[type=date],[type=password]),select){height:calc(32px * var(--mfc-k,1));padding:0 calc(10px * var(--mfc-k,1));border:.5px solid var(--stroke);border-radius:var(--r-md);font-size:calc(13px * var(--mfc-k,1));color:var(--ink)}
.dfish.con :is(input:not([type=checkbox],[type=radio],[type=file]),textarea){background:transparent}
.dfish.con input[type=number]{width:64px;padding:0 6px;text-align:center;font-variant-numeric:tabular-nums}
.dfish.con textarea{padding:8px 12px;border:.5px solid var(--stroke);border-radius:var(--r-lg);line-height:calc(20px * var(--mfc-k,1))}
.dfish.con select{max-width:280px}
.dfish.con :is(input[type=checkbox],input[type=radio]){accent-color:var(--fill)}

.dfish.con .tag{padding:1px 8px;border:0;corner-shape:round;background:var(--module);line-height:17px;color:var(--soft)}
.dfish.con .badge{background:var(--blue)}
.dfish.con .chip{height:calc(28px * var(--mfc-k,1));padding:0 calc(10px * var(--mfc-k,1));border:.5px solid var(--edge);corner-shape:round;font-size:calc(12px * var(--mfc-k,1));color:var(--soft)}
.dfish.con .chip:hover:not(:disabled){border-color:var(--edge);background:var(--hover);color:var(--ink)}
.dfish.con .chip.on{border-color:transparent;background:var(--fill);color:var(--on-fill)}
.dfish.con .chip.on:hover:not(:disabled){background:var(--fill-hover);color:var(--on-fill)}
.dfish.con .chip.her,.dfish.con .chip.her:hover:not(:disabled){opacity:1;border-color:transparent;background:var(--module);color:var(--soft)}
.dfish.con .chip.blk{border-style:dashed}
.dfish.con .famhd{height:32px;border-radius:var(--r-sm)}
.dfish.con .famhd:hover:not(:disabled){background:var(--hover)}
.dfish.con :is(.chipsnote,.migratenote){padding:10px 14px;border-radius:var(--r-lg);background:var(--module);font-size:12px;line-height:18px}
.dfish.con .migratenote{border:0;border-left:0}
.dfish.con .said{margin:0;padding:10px 14px;border:0;border-radius:var(--r-lg);background:var(--module)}
.dfish.con .said+.said{margin-top:8px}
.dfish.con pre{line-height:19px}

.dfish.con :is(.tabs,.seg){display:inline-flex;flex-wrap:nowrap;align-self:flex-start;gap:2px;max-width:100%;overflow-x:auto;scrollbar-width:none;padding:3px;border:0;border-radius:var(--r-md);background:var(--module)}
.dfish.con :is(.tab,.seg>button){flex:none;height:28px;padding:0 12px;border:0;border-radius:var(--r-sm);background:transparent;font-size:13px;color:var(--soft)}
.dfish.con :is(.tab,.seg>button).on,.dfish.con :is(.tab,.seg>button).on:hover{background:var(--dsw-alias-bg-layer-1,var(--base));color:var(--ink);font-weight:500;box-shadow:0 0 0 .5px var(--stroke)}

.dfish.con details>summary{display:flex;align-items:center;gap:6px;list-style:none;cursor:pointer;font-size:13px;line-height:20px;color:var(--soft)}
.dfish.con details.card>summary{color:var(--ink)}
.dfish.con details.card>summary strong{font-weight:500}
.dfish.con details>summary::-webkit-details-marker{display:none}
.dfish.con details>summary::before{content:"";flex:none;width:6px;height:6px;margin:0 3px;border:solid currentColor;border-width:0 1.500px 1.500px 0;transform:rotate(-45deg);transition:transform .15s}
.dfish.con details[open]>summary::before{transform:rotate(45deg)}
.dfish.con details.adv{margin:0}
.dfish.con details.adv .advbody{margin-top:12px;gap:14px}
.dfish.con details.card[open]>summary{margin-bottom:14px}

.dfish.con .mem-badge{padding:1px 8px;border:0;corner-shape:round;background:var(--module)}
.dfish.con .mem-title .mem-name{font-weight:500}
.dfish.con .mem-refresh{border:0;border-radius:var(--r-sm)}
.dfish.con .webui-entry{min-height:0;border:.5px solid var(--stroke);border-radius:var(--r-xl);background:var(--card);box-shadow:none}
.dfish.con .webui-entry:hover{border-color:var(--stroke);background:var(--hover)}
.dfish.con .webui-entry-icon{flex-basis:36px;width:36px;height:36px;border-radius:var(--r-md);background:var(--module);color:var(--ink)}
.dfish.con .webui-entry-title{font-weight:500}
.dfish.con .histcard{border:.5px solid var(--stroke);border-radius:var(--r-lg);background:var(--card)}
.dfish.con .histcard:hover{border-color:var(--stroke);background:var(--hover)}
.dfish.con .faq-panel{border:.5px solid var(--stroke);border-radius:var(--r-lg);background:transparent}
.dfish.con .qrcard{border-radius:var(--r-xl)}
.dfish.con .ghlink{margin-left:-4px}
@media (pointer:coarse){
.dfish.con :is(input:is([type=text],[type=number],[type=time],[type=date],[type=password]),select,textarea){font-size:16px}
.dfish.con :is(input:is([type=text],[type=number],[type=time],[type=date],[type=password]),select),${LINE_BTN}{height:40px}
.dfish.con .step{width:40px;height:40px}
}
@container mfc (max-width:719px){
.dfish.con .fld>.fl+.row:has(input[type=time]){grid-column:1 / -1;justify-self:start}
.dfish.con .fld>.fl+.row~.dim{text-align:start}
.dfish.con .rt{gap:12px}
.dfish.con select{max-width:46vw}
}
`

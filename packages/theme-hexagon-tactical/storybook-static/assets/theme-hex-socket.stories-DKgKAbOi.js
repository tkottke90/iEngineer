import{b as o}from"./lit-element-De-BZKnp.js";import"./theme-hex-socket-CxhGVK1m.js";import"./theme-chip-CJRX0jmc.js";import"./theme-styles-8LjLTjjR.js";import"./if-defined-DT9AlIaG.js";const b={title:"Theme/Hexagon Tactical WC/Hex Socket",parameters:{intro:{tag:"theme-hex-socket",title:"Hex Socket",description:["One cell of a hex board: a button clipped to a hexagon, with a bevelled grey rim (lighter at the top, darker at the bottom) around a dark radial well. A chip slotted in sits in the well like a tile in its socket.","empty shows a faint hex outline in the well, add a lighter well with a plus, and selected turns the rim lime. step puts a small lime number in the lower corner, the order the tile runs in. Name each socket with aria-label."]}},render:e=>o`
    <div style="position: relative; width: 90px; height: 80px;">
      <theme-hex-socket
        q="0"
        r="0"
        ?empty=${e.empty}
        ?add=${e.add}
        ?selected=${e.selected}
        step=${e.step}
        aria-label=${e.ariaLabel}
      >
        ${e.showChip?o`<theme-chip style="--size: 45%"></theme-chip>`:null}
      </theme-hex-socket>
    </div>
  `,args:{empty:!1,add:!1,selected:!1,step:"",showChip:!0,ariaLabel:"Socket"}},t={args:{step:"7"}},a={args:{empty:!0,showChip:!1}},r={args:{add:!0,showChip:!1}},s={args:{selected:!0,add:!0,showChip:!1}};var i,l,d;t.parameters={...t.parameters,docs:{...(i=t.parameters)==null?void 0:i.docs,source:{originalSource:`{
  args: {
    step: "7"
  }
}`,...(d=(l=t.parameters)==null?void 0:l.docs)==null?void 0:d.source}}};var p,c,n;a.parameters={...a.parameters,docs:{...(p=a.parameters)==null?void 0:p.docs,source:{originalSource:`{
  args: {
    empty: true,
    showChip: false
  }
}`,...(n=(c=a.parameters)==null?void 0:c.docs)==null?void 0:n.source}}};var h,m,u;r.parameters={...r.parameters,docs:{...(h=r.parameters)==null?void 0:h.docs,source:{originalSource:`{
  args: {
    add: true,
    showChip: false
  }
}`,...(u=(m=r.parameters)==null?void 0:m.docs)==null?void 0:u.source}}};var w,g,f;s.parameters={...s.parameters,docs:{...(w=s.parameters)==null?void 0:w.docs,source:{originalSource:`{
  args: {
    selected: true,
    add: true,
    showChip: false
  }
}`,...(f=(g=s.parameters)==null?void 0:g.docs)==null?void 0:f.source}}};const $=["HoldingAChip","Empty","AddSocket","Selected"];export{r as AddSocket,a as Empty,t as HoldingAChip,s as Selected,$ as __namedExportsOrder,b as default};

import{b as p,w as c}from"./lit-element-De-BZKnp.js";import"./theme-transport-control-DKsb5OsK.js";import"./theme-styles-8LjLTjjR.js";const d=c`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l12 8-12 8z" fill="currentColor"/></svg>`,m=c`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" fill="currentColor"/></svg>`,b={title:"Theme/Hexagon Tactical WC/Transport Control",parameters:{intro:{tag:"theme-transport-control",title:"Transport Control",description:["A play or stop style control: a flatter 64 by 56px key with a 3px grey border and a muted icon. While pressed its border and icon turn lime with a faint glow, and it exposes aria-pressed.","label is its accessible name; the slotted icon is decoration."]}},render:t=>p`
    <theme-transport-control ?pressed=${t.pressed} label=${t.label}>
      ${t.icon==="play"?d:m}
    </theme-transport-control>
  `,args:{pressed:!1,label:"Play",icon:"play"}},e={args:{pressed:!0}},r={args:{pressed:!1,label:"Stop",icon:"stop"}};var s,o,a;e.parameters={...e.parameters,docs:{...(s=e.parameters)==null?void 0:s.docs,source:{originalSource:`{
  args: {
    pressed: true
  }
}`,...(a=(o=e.parameters)==null?void 0:o.docs)==null?void 0:a.source}}};var n,i,l;r.parameters={...r.parameters,docs:{...(n=r.parameters)==null?void 0:n.docs,source:{originalSource:`{
  args: {
    pressed: false,
    label: "Stop",
    icon: "stop"
  }
}`,...(l=(i=r.parameters)==null?void 0:i.docs)==null?void 0:l.source}}};const v=["Active","Inactive"];export{e as Active,r as Inactive,v as __namedExportsOrder,b as default};

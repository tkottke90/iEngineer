import{b as x,w as S}from"./lit-element-De-BZKnp.js";import"./theme-chip-CJRX0jmc.js";import"./theme-styles-8LjLTjjR.js";const y=S`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3L4 11h5v3h6v-3h5z" fill="currentColor"/></svg>`,W={title:"Theme/Hexagon Tactical WC/Chip",parameters:{intro:{tag:"theme-chip",title:"Chip",description:["A round game tile. Its face is a radial gradient lit from above, separated by a 4px void gap from a thin 3px outer ring, so it reads as a token seated in a bezel. Default is graphite; blue and rust are the two tile colours, each with its own brighter ring. Slot a glyph or an SVG icon, which is sized to 58% of the tile.","Charge swaps the ring for a eight-segment red gauge filled to charge (0 to 1). Wheel is a red-and-grey segmented dial with a dark hub. nub adds a small white pointer on the ring, turned by rotation in degrees, to show which way a tile faces."]}},render:e=>x`
    <theme-chip
      variant=${e.variant}
      .charge=${e.charge}
      ?nub=${e.nub}
      .rotation=${e.rotation}
      style="--size: 50px"
    >
      ${e.variant==="charge"?e.label:y}
    </theme-chip>
  `,args:{variant:"default",charge:.5,nub:!0,rotation:60,label:"C1"}},a={},r={args:{variant:"blue"}},t={args:{variant:"rust"}},s={args:{variant:"charge",nub:!1,charge:.6,label:"C2"}},o={args:{variant:"wheel",nub:!1}};var n,i,c;a.parameters={...a.parameters,docs:{...(n=a.parameters)==null?void 0:n.docs,source:{originalSource:"{}",...(c=(i=a.parameters)==null?void 0:i.docs)==null?void 0:c.source}}};var l,h,u;r.parameters={...r.parameters,docs:{...(l=r.parameters)==null?void 0:l.docs,source:{originalSource:`{
  args: {
    variant: "blue"
  }
}`,...(u=(h=r.parameters)==null?void 0:h.docs)==null?void 0:u.source}}};var d,g,p;t.parameters={...t.parameters,docs:{...(d=t.parameters)==null?void 0:d.docs,source:{originalSource:`{
  args: {
    variant: "rust"
  }
}`,...(p=(g=t.parameters)==null?void 0:g.docs)==null?void 0:p.source}}};var m,b,v;s.parameters={...s.parameters,docs:{...(m=s.parameters)==null?void 0:m.docs,source:{originalSource:`{
  args: {
    variant: "charge",
    nub: false,
    charge: 0.6,
    label: "C2"
  }
}`,...(v=(b=s.parameters)==null?void 0:b.docs)==null?void 0:v.source}}};var f,w,C;o.parameters={...o.parameters,docs:{...(f=o.parameters)==null?void 0:f.docs,source:{originalSource:`{
  args: {
    variant: "wheel",
    nub: false
  }
}`,...(C=(w=o.parameters)==null?void 0:w.docs)==null?void 0:C.source}}};const B=["Default","Blue","Rust","Charge","Wheel"];export{r as Blue,s as Charge,a as Default,t as Rust,o as Wheel,B as __namedExportsOrder,W as default};

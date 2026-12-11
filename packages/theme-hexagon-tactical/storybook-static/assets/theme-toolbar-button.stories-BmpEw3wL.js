import{b as S,w as P}from"./lit-element-De-BZKnp.js";import"./theme-toolbar-button-BMsK4b_C.js";import"./theme-styles-8LjLTjjR.js";const v=P`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7 9l5-5 5 5M4 15v5h16v-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="square"/></svg>`,A={title:"Theme/Hexagon Tactical WC/Toolbar Button",parameters:{intro:{tag:"theme-toolbar-button",title:"Toolbar Button",description:["A square 56px key with Button's gradient face, void border and hard ledge, sized for an icon or a single glyph. Graphite is the default. Steel is a light brushed face with dark ink, for the tool you want found first. Danger is a dark red face with red ink.","Toggle adds a dark folded corner at the bottom right and lights lime while pressed, exposing aria-pressed. label is the button's accessible name; icon-only buttons need it."]}},render:e=>S`
    <theme-toolbar-button
      material=${e.material}
      ?pressed=${e.pressed}
      label=${e.label}
    >
      ${e.content==="icon"?v:e.content}
    </theme-toolbar-button>
  `,args:{material:"graphite",pressed:!1,label:"Action",content:"a"}},r={},a={args:{material:"steel",content:"icon",label:"Upload"}},t={args:{material:"danger",content:"icon",label:"Delete"}},o={args:{material:"toggle",pressed:!0,content:"a",label:"Program A"}},s={args:{material:"toggle",pressed:!1,content:"b",label:"Program B"}};var n,l,i;r.parameters={...r.parameters,docs:{...(n=r.parameters)==null?void 0:n.docs,source:{originalSource:"{}",...(i=(l=r.parameters)==null?void 0:l.docs)==null?void 0:i.source}}};var c,d,g;a.parameters={...a.parameters,docs:{...(c=a.parameters)==null?void 0:c.docs,source:{originalSource:`{
  args: {
    material: "steel",
    content: "icon",
    label: "Upload"
  }
}`,...(g=(d=a.parameters)==null?void 0:d.docs)==null?void 0:g.source}}};var m,p,u;t.parameters={...t.parameters,docs:{...(m=t.parameters)==null?void 0:m.docs,source:{originalSource:`{
  args: {
    material: "danger",
    content: "icon",
    label: "Delete"
  }
}`,...(u=(p=t.parameters)==null?void 0:p.docs)==null?void 0:u.source}}};var b,h,f;o.parameters={...o.parameters,docs:{...(b=o.parameters)==null?void 0:b.docs,source:{originalSource:`{
  args: {
    material: "toggle",
    pressed: true,
    content: "a",
    label: "Program A"
  }
}`,...(f=(h=o.parameters)==null?void 0:h.docs)==null?void 0:f.source}}};var k,T,w;s.parameters={...s.parameters,docs:{...(k=s.parameters)==null?void 0:k.docs,source:{originalSource:`{
  args: {
    material: "toggle",
    pressed: false,
    content: "b",
    label: "Program B"
  }
}`,...(w=(T=s.parameters)==null?void 0:T.docs)==null?void 0:w.source}}};const U=["Graphite","Steel","Danger","TogglePressed","ToggleUnpressed"];export{t as Danger,r as Graphite,a as Steel,o as TogglePressed,s as ToggleUnpressed,U as __namedExportsOrder,A as default};

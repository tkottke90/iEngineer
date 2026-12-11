import{b as p}from"./lit-element-De-BZKnp.js";import"./theme-slots-DK6K3gBQ.js";import"./theme-styles-8LjLTjjR.js";const w={title:"Theme/Hexagon Tactical WC/Slots",parameters:{intro:{tag:"theme-slots",title:"Slots",description:["A segmented meter: a row of skewed bars, like a charge track on a device panel. The first on bars light lime with a soft glow, the next hot bars light red, and the rest stay dark void with a grey edge.","It is exposed as a meter (value is on plus hot, max is total), so give it a label naming what it measures."]}},render:e=>p`<theme-slots
      total=${e.total}
      on=${e.on}
      hot=${e.hot}
      label=${e.label}
    ></theme-slots>`,args:{total:6,on:2,hot:0,label:"C1 charge"}},t={},a={args:{on:0,hot:3,label:"C2 charge"}},o={args:{on:6,hot:0}};var r,s,n;t.parameters={...t.parameters,docs:{...(r=t.parameters)==null?void 0:r.docs,source:{originalSource:"{}",...(n=(s=t.parameters)==null?void 0:s.docs)==null?void 0:n.source}}};var l,c,i;a.parameters={...a.parameters,docs:{...(l=a.parameters)==null?void 0:l.docs,source:{originalSource:`{
  args: {
    on: 0,
    hot: 3,
    label: "C2 charge"
  }
}`,...(i=(c=a.parameters)==null?void 0:c.docs)==null?void 0:i.source}}};var m,h,d;o.parameters={...o.parameters,docs:{...(m=o.parameters)==null?void 0:m.docs,source:{originalSource:`{
  args: {
    on: 6,
    hot: 0
  }
}`,...(d=(h=o.parameters)==null?void 0:h.docs)==null?void 0:d.source}}};const x=["OnOnly","Hot","Full"];export{o as Full,a as Hot,t as OnOnly,x as __namedExportsOrder,w as default};

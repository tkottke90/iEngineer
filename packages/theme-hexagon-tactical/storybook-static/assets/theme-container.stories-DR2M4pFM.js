import{b as u}from"./lit-element-De-BZKnp.js";import"./theme-item-BpLSh5jl.js";import"./theme-styles-8LjLTjjR.js";import"./static-LLyo9YOw.js";import"./panel-frame-DjE1mFKy.js";const A={title:"Theme/Hexagon Tactical WC/Container",parameters:{intro:{tag:"theme-container",title:"Container",description:["The same cut-corner panel frame as Card, without a title, for grouping content: a 3px grey border layer around a dark gradient fill, with a soft drop shadow.","It renders as a div, ol or ul with list styling removed, so a list keeps its semantics inside the frame. Pair it with Item for rows."]}},render:a=>u`
    <theme-container as=${a.as}>
      <theme-item as=${a.as==="div"?"div":"li"}>First item</theme-item>
      <theme-item as=${a.as==="div"?"div":"li"}>Second item</theme-item>
    </theme-container>
  `,args:{as:"div"}},e={args:{as:"div"}},r={args:{as:"ol"}},s={args:{as:"ul"}};var t,o,i;e.parameters={...e.parameters,docs:{...(t=e.parameters)==null?void 0:t.docs,source:{originalSource:`{
  args: {
    as: "div"
  }
}`,...(i=(o=e.parameters)==null?void 0:o.docs)==null?void 0:i.source}}};var n,d,m;r.parameters={...r.parameters,docs:{...(n=r.parameters)==null?void 0:n.docs,source:{originalSource:`{
  args: {
    as: "ol"
  }
}`,...(m=(d=r.parameters)==null?void 0:d.docs)==null?void 0:m.source}}};var c,p,l;s.parameters={...s.parameters,docs:{...(c=s.parameters)==null?void 0:c.docs,source:{originalSource:`{
  args: {
    as: "ul"
  }
}`,...(l=(p=s.parameters)==null?void 0:p.docs)==null?void 0:l.source}}};const x=["AsDiv","AsOrderedList","AsUnorderedList"];export{e as AsDiv,r as AsOrderedList,s as AsUnorderedList,x as __namedExportsOrder,A as default};

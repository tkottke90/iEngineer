import{i as m,a as f}from"./lit-element-De-BZKnp.js";import{t as v,n as x,a as h}from"./theme-styles-8LjLTjjR.js";import{i as l,u}from"./static-LLyo9YOw.js";var y=Object.defineProperty,b=Object.getOwnPropertyDescriptor,c=(s,e,o,r)=>{for(var t=r>1?void 0:r?b(e,o):e,n=s.length-1,i;n>=0;n--)(i=s[n])&&(t=(r?i(e,o,t):i(t))||t);return r&&t&&y(e,o,t),t};const p={body:l`p`,caption:l`small`};let a=class extends f{constructor(){super(...arguments),this.variant="body"}render(){const s=p[this.variant]??p.body,e=this.variant==="caption"?"font-sans block text-text-muted text-[0.8125rem]":"font-sans m-0 text-text leading-relaxed";return u`<${s} class=${e}><slot></slot></${s}>`}};a.styles=[v,m`
      :host {
        display: block;
      }
    `];c([x({type:String})],a.prototype,"variant",2);a=c([h("theme-text")],a);

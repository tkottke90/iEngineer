import{i as f,a as x}from"./lit-element-De-BZKnp.js";import{t as h,n as u,a as v}from"./theme-styles-8LjLTjjR.js";import{i as l,u as d}from"./static-LLyo9YOw.js";var b=Object.defineProperty,g=Object.getOwnPropertyDescriptor,c=(s,e,n,o)=>{for(var t=o>1?void 0:o?g(e,n):e,a=s.length-1,i;a>=0;a--)(i=s[a])&&(t=(o?i(e,n,t):i(t))||t);return o&&t&&b(e,n,t),t};const m={1:l`h1`,2:l`h2`,3:l`h3`,4:l`h4`},p={1:"font-sans text-text text-3xl font-bold tracking-wide uppercase m-0",2:"font-sans text-text text-2xl font-bold tracking-wide uppercase m-0",3:"font-sans text-text text-xl font-semibold m-0",4:"font-sans text-text text-lg font-semibold m-0"};let r=class extends x{constructor(){super(...arguments),this.level=1}render(){const s=m[this.level]??m[1],e=p[this.level]??p[1];return d`<${s} class=${e}><slot></slot></${s}>`}};r.styles=[h,f`
      :host {
        display: block;
      }
    `];c([u({type:Number})],r.prototype,"level",2);r=c([v("theme-heading")],r);

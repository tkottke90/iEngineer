import{i as h,a as m,b as p}from"./lit-element-De-BZKnp.js";import{t as c,n as d,a as f}from"./theme-styles-8LjLTjjR.js";import{p as v}from"./panel-frame-DjE1mFKy.js";var u=Object.defineProperty,g=Object.getOwnPropertyDescriptor,o=(n,t,a,s)=>{for(var e=s>1?void 0:s?g(t,a):t,l=n.length-1,i;l>=0;l--)(i=n[l])&&(e=(s?i(t,a,e):i(e))||e);return s&&e&&u(t,a,e),e};let r=class extends m{constructor(){super(...arguments),this.heading=""}render(){return p`
      <div class="panel">
        ${this.heading?p`<h2 class="panel-title">${this.heading}</h2>`:null}
        <slot></slot>
      </div>
    `}};r.styles=[c,v,h`
      :host {
        display: block;
      }
    `];o([d({type:String})],r.prototype,"heading",2);r=o([f("theme-card")],r);

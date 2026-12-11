import{i as u,a as c,b as p}from"./lit-element-De-BZKnp.js";import{t as f,n as g,a as m}from"./theme-styles-8LjLTjjR.js";import{p as b}from"./panel-frame-DjE1mFKy.js";var x=Object.defineProperty,q=Object.getOwnPropertyDescriptor,i=(a,t,r,o)=>{for(var e=o>1?void 0:o?q(t,r):t,n=a.length-1,l;n>=0;n--)(l=a[n])&&(e=(o?l(t,r,e):l(e))||e);return o&&e&&x(t,r,e),e};const y={info:"Info",tip:"Tip",question:"Question",success:"Success",warning:"Warning",failure:"Failure",danger:"Danger",bug:"Bug",example:"Example",quote:"Quote"},d={info:"--color-info-500",tip:"--color-tip-500",question:"--color-question-500",success:"--color-success-500",warning:"--color-warning-500",failure:"--color-failure-500",danger:"--color-danger-500",bug:"--color-bug-500",example:"--color-example-500",quote:"--color-quote-500"},h={info:"text-info-500",tip:"text-tip-500",question:"text-question-500",success:"text-success-500",warning:"text-warning-500",failure:"text-failure-500",danger:"text-danger-500",bug:"text-bug-500",example:"text-example-500",quote:"text-quote-500"};let s=class extends c{constructor(){super(...arguments),this.type="info"}render(){return p`
      <blockquote class="panel" style="--border: var(${d[this.type]})">
        <span
          class="label block text-sm font-semibold tracking-widest uppercase mb-1 ${h[this.type]}"
          >${y[this.type]}</span
        >
        <slot></slot>
      </blockquote>
    `}};s.styles=[f,b,u`
      :host {
        display: block;
      }
      blockquote {
        margin: 0;
      }
    `];i([g({type:String,reflect:!0})],s.prototype,"type",2);s=i([m("theme-blockquote")],s);

import{i as b,a as c,b as h}from"./lit-element-De-BZKnp.js";import{t as d,n as i,a as u}from"./theme-styles-8LjLTjjR.js";var m=Object.defineProperty,v=Object.getOwnPropertyDescriptor,s=(a,o,e,l)=>{for(var r=l>1?void 0:l?v(o,e):o,n=a.length-1,p;n>=0;n--)(p=a[n])&&(r=(l?p(o,e,r):p(r))||r);return l&&r&&m(o,e,r),r};let t=class extends c{constructor(){super(...arguments),this.total=6,this.on=0,this.hot=0,this.label=""}render(){const a=Array.from({length:this.total},(o,e)=>e<this.on?"on":e<this.on+this.hot?"hot":"");return h`<span
      class="slots"
      role="meter"
      aria-label=${this.label}
      aria-valuenow=${this.on+this.hot}
      aria-valuemax=${this.total}
    >
      ${a.map(o=>h`<i class=${o}></i>`)}
    </span>`}};t.styles=[d,b`
      :host {
        display: inline-block;
      }
      .slots {
        display: flex;
        gap: 5px;
      }
      .slots i {
        width: 12px;
        height: 28px;
        border: 2px solid var(--color-border-hi);
        transform: skewX(-22deg);
        background: var(--color-void);
      }
      .slots i.on {
        background: var(--color-brand-500);
        border-color: var(--color-brand-400);
        box-shadow: 0 0 6px rgb(163 206 66 / 0.5);
      }
      .slots i.hot {
        background: var(--color-danger-500);
        border-color: var(--color-danger-500);
        box-shadow: 0 0 6px rgb(224 87 60 / 0.5);
      }
    `];s([i({type:Number})],t.prototype,"total",2);s([i({type:Number})],t.prototype,"on",2);s([i({type:Number})],t.prototype,"hot",2);s([i({type:String})],t.prototype,"label",2);t=s([u("theme-slots")],t);

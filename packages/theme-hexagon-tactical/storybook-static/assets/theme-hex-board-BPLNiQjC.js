import{i as c,a as y,b as w}from"./lit-element-De-BZKnp.js";import{t as v,n as i,a as m}from"./theme-styles-8LjLTjjR.js";var n=Object.defineProperty,u=Object.getOwnPropertyDescriptor,o=(h,r,p,s)=>{for(var t=s>1?void 0:s?u(r,p):r,l=h.length-1,a;l>=0;l--)(a=h[l])&&(t=(s?a(r,p,t):a(t))||t);return s&&t&&n(r,p,t),t};let e=class extends y{constructor(){super(...arguments),this.cols=5,this.rows=5,this.w=88}updated(){this.style.setProperty("--w",`${this.w}px`),this.style.setProperty("--cols",String(this.cols)),this.style.setProperty("--rows",String(this.rows))}render(){return w`<slot></slot>`}};e.styles=[v,c`
      :host {
        position: relative;
        display: block;
        --h: calc(var(--w) * 0.866);
        width: calc((var(--cols) * 0.75 + 0.25) * var(--w));
        height: calc((var(--rows) + 0.5) * var(--h));
      }
    `];o([i({type:Number})],e.prototype,"cols",2);o([i({type:Number})],e.prototype,"rows",2);o([i({type:Number})],e.prototype,"w",2);e=o([m("theme-hex-board")],e);

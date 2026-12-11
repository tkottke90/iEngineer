import{i as p,a as n,b as u}from"./lit-element-De-BZKnp.js";import{t as c,n as y,a as d}from"./theme-styles-8LjLTjjR.js";import{p as f}from"./panel-frame-DjE1mFKy.js";var v=Object.defineProperty,h=Object.getOwnPropertyDescriptor,i=(l,e,a,t)=>{for(var r=t>1?void 0:t?h(e,a):e,m=l.length-1,o;m>=0;m--)(o=l[m])&&(r=(t?o(e,a,r):o(r))||r);return t&&r&&v(e,a,r),r};let s=class extends n{constructor(){super(...arguments),this.summary=""}render(){return u`
      <details class="panel diag">
        <summary>${this.summary}</summary>
        <div style="margin-top: 0.75rem">
          <slot></slot>
        </div>
      </details>
    `}};s.styles=[c,f,p`
      :host {
        display: block;
      }
      summary {
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--color-brand-500);
        cursor: pointer;
      }
      summary::-webkit-details-marker {
        color: var(--color-brand-500);
      }
    `];i([y({type:String})],s.prototype,"summary",2);s=i([d("theme-detail")],s);

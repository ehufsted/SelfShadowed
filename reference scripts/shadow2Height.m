function [ h ] = shadow2Height( X,Y, im, lightPos, bounds,cutoff )
%UNTITLED3 Summary of this function goes here
%   Detailed explanation goes here

dpx = X(1,2)-X(1,1);

maxL = sqrt((max(X(:))-min(X(:))).^2+(max(Y(:))-min(Y(:))).^2);
h = bounds(:,1)*0;
for i = 1:size(bounds,1)
    %find the line, on the plane, from the lightPos to past the boundary point
    L = [bounds(i,1)-lightPos(1) bounds(i,2)-lightPos(2)];
    if(sum(L.^2)==0)
        L = 10^-6*[1 1];
    end
    L = L/sqrt(sum(L.^2));
    %project the shadow
    Lxs = bounds(i,1)+L(1)*(dpx:dpx/2:maxL);
    Lys = bounds(i,2)+L(2)*(dpx:dpx/2:maxL);
    %find the first place it exits the dark region
    vs = interp2(X,Y,im,Lxs,Lys,'linear',1);
    vEndi = find(vs>cutoff,1,'first');
%     vEndi = vEndi-2;
    if(~isempty(vEndi) && vEndi>1)
%         tip = [Lxs(vEndi) Lys(vEndi)];
        %interpolate to find edge more closely
        tip = [(-vs(vEndi)*Lxs(vEndi-1)+cutoff*Lxs(vEndi-1)+vs(vEndi-1)*Lxs(vEndi)-cutoff*Lxs(vEndi)),...
               (-vs(vEndi)*Lys(vEndi-1)+cutoff*Lys(vEndi-1)+vs(vEndi-1)*Lys(vEndi)-cutoff*Lys(vEndi))]/(vs(vEndi-1)-vs(vEndi));
        rB = sqrt(sum([bounds(i,1)-lightPos(1) bounds(i,2)-lightPos(2)].^2));
        rS = sqrt(sum([tip(1)-lightPos(1) tip(2)-lightPos(2)].^2));
        h(i) = lightPos(3)*(1-rB/rS);
    end
end

end


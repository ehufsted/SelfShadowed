clear all
close all
clc
minPxEdgeLength = 10;
minPxItemArea = 20;
minH = .03;
w = 3;
lightPos = [-w/2,-w/2,2];

im = imread('stormtrooper.jpg');
% im = imread('rebel.jpg');
% im = imread('2.bmp');
if(size(im,3)~=1)
    im = rgb2gray(im);
end
im = imresize(im,.5);
im = (im-min(im(:)))/(max(im(:))-min(im(:)));
im = double(im>.5);


%simplify image by removing the small feathers
im = ~bwareaopen(~bwareaopen(im, minPxItemArea),minPxItemArea);
%%


im = flipud(im);
nx = size(im,2);
ny = size(im,1);

dpx = w/nx;
minEdgeLength = minPxEdgeLength*dpx;

x = ((1:nx)-1)*dpx;
y = ((1:ny)-1)*dpx;

[X,Y] = meshgrid(x,y);

%%
%find edges of the image
c = bwboundaries(im);
%add the boundaries of the edges, in case they need to cast shadows
ex = [x(1:end-1) x(end)+zeros(1,ny-1) fliplr(x(2:end)) x(1)+zeros(1,ny-1)];
ey = [x(1:end-1)*0+y(1) y(1:end-1) x(1:end-1)*0+y(end) fliplr(y(2:end))];
c{end+1} = [ey' ex']/dpx+1;

%remove all really short edges
for i=numel(c):-1:1
    if(size(c{i},1)<minEdgeLength/dpx)
        c(i) = [];
    end
end
%blur the image to get a smoother boundary
imBlur = imfilter(double(im),fspecial('gaussian'));
cutoff = 0.9; %it's fairly smooth here
% for each point in the boundary, project its shadow to find where it hits
%  another edge.
for i=1:numel(c)
    bx{i} = (c{i}(:,2)-1)*dpx;
    by{i} = (c{i}(:,1)-1)*dpx;
%     bx{i} = smooth(bx{i});
%     by{i} = smooth(by{i});
    h = shadow2Height( X,Y, imBlur, lightPos, [bx{i} by{i}], cutoff );
    bz{i} = h;
    %figure out the right amount to circshift to make it contigiuous
    %could make this more clever to remove more dead space.
%     di = find(bz{i}==0,1,'first');
%     bx{i} = circshift(bx{i},-di+1);
%     by{i} = circshift(by{i},-di+1);
%     bz{i} = circshift(bz{i},-di+1);

    %first, shift such that all the zeros are displayed
    [~,di] = max(bz{i});
    bx{i} = circshift(bx{i},-di+1);
    by{i} = circshift(by{i},-di+1);
    bz{i} = circshift(bz{i},-di+1);
    %now find the locations of the starts and ends of breaks
    %these are the locations of its first, and last zero.
    breakStart = find([0; diff(bz{i}>=minH)]<0);
    breakEnd = find([0; diff(bz{i}>=minH)]>0)-1;
    if(numel(breakStart)~=numel(breakEnd))
        breakEnd = [breakEnd; numel(bx{i})];
    end
    [cutLength,di]=max(breakEnd-breakStart);
    if(~isempty(di) && cutLength>3)
        di = breakEnd(di);
        bx{i} = circshift(bx{i},-di+1);
        by{i} = circshift(by{i},-di+1);
        bz{i} = circshift(bz{i},-di+1);
        iCut = find(bz{i}>minH,1,'last')+1;
        if(~isempty(iCut) && iCut<=numel(bx{i}))
            bx{i} = bx{i}(1:iCut);
            by{i} = by{i}(1:iCut);
            bz{i} = bz{i}(1:iCut);
        end
    end
    
    stem3(bx{i}(bz{i}>minH),by{i}(bz{i}>=minH),bz{i}(bz{i}>=minH),'b')
%     stem3(bx{i}(bz{i}<=minH),by{i}(bz{i}<minH),bz{i}(bz{i}<minH),'b')
    hold on
    ds = [0; sqrt(diff(bx{i}).^2+diff(by{i}).^2)];
    s{i} = cumsum(ds);
end
campos(lightPos)
camproj('perspective')
%%
figure
for i = 1:numel(c)
    subplot(ceil(numel(c)/2),4,2*i-1)
    plot(s{i},bz{i},'.:r',s{i}(bz{i}<minH),bz{i}(bz{i}<minH),'b.')
    axis tight
%     axis equal
    
    subplot(ceil(numel(c)/2),4,2*i)
    imagesc(x,y,im)
    hold on
    plot(bx{i}(bz{i}<minH),by{i}(bz{i}<minH),'.b',...
         bx{i}(bz{i}>=minH),by{i}(bz{i}>=minH),'.r')
    set(gca,'ydir','normal')
    colormap(bone)
end